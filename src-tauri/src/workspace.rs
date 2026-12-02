use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::{BufRead, BufReader},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

#[derive(Clone, Deserialize)]
struct Credentials {
    url: String,
    owner: String,
    agent: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    url: String,
    agent_token: String,
    node_path: PathBuf,
    mcp_path: PathBuf,
}

struct Service {
    child: Child,
    credentials: Credentials,
}

impl Service {
    fn stop(&mut self) {
        // Closing stdin lets Node finish an in-flight disk write. A crashed parent also closes it.
        drop(self.child.stdin.take());
        let deadline = Instant::now() + Duration::from_millis(1500);
        while Instant::now() < deadline {
            match self.child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(25)),
                Err(_) => break,
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct Workspace(Mutex<Option<Service>>);

impl Workspace {
    fn lock(&self) -> Result<MutexGuard<'_, Option<Service>>, String> {
        self.0.lock().map_err(|_| "Workspace state is unavailable".into())
    }

    fn check(service: &mut Option<Service>) -> Result<(), String> {
        if let Some(running) = service {
            if running.child.try_wait().map_err(|e| e.to_string())?.is_some() {
                *service = None;
            }
        }
        Ok(())
    }

    pub fn start(&self, resources: &Path, data: &Path) -> Result<(), String> {
        let mut service = self.lock()?;
        Self::check(&mut service)?;
        if service.is_some() {
            return Ok(());
        }
        fs::create_dir_all(data).map_err(|e| e.to_string())?;
        let mut child = Command::new(resources.join("node.exe"))
            .arg(resources.join("tools/server.mjs"))
            .arg("--managed-desktop")
            .current_dir(resources)
            .env_clear()
            .env("OHMWORK_DATA_DIR", data)
            .env("PORT", "0")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .spawn()
            .map_err(|e| format!("Could not launch the bundled workspace service: {e}"))?;

        let stdout = child.stdout.take().expect("the service stdout is piped");
        let (send, ready) = mpsc::channel();
        thread::spawn(move || {
            let mut line = String::new();
            let result = BufReader::new(stdout)
                .read_line(&mut line)
                .map_err(|e| e.to_string())
                .and_then(|_| serde_json::from_str::<Credentials>(&line).map_err(|_| "The service did not send its startup message".into()))
                .and_then(|credentials| {
                    let loopback = credentials.url.strip_prefix("http://127.0.0.1:")
                        .and_then(|port| port.parse::<u16>().ok()).is_some_and(|port| port != 0);
                    let token = |text: &str| text.len() == 64 && text.bytes().all(|byte| byte.is_ascii_hexdigit());
                    if loopback && token(&credentials.owner) && token(&credentials.agent) && credentials.owner != credentials.agent {
                        Ok(credentials)
                    } else {
                        Err("Unexpected workspace address or credentials".into())
                    }
                });
            let _ = send.send(result);
        });

        match ready.recv_timeout(Duration::from_secs(8)) {
            Ok(Ok(credentials)) => {
                *service = Some(Service { child, credentials });
                Ok(())
            }
            response => {
                let _ = child.kill();
                let _ = child.wait();
                Err(match response {
                    Ok(Err(message)) => message,
                    _ => "The workspace service did not start within eight seconds".into(),
                })
            }
        }
    }

    pub fn stop(&self) -> Result<(), String> {
        if let Some(mut service) = self.lock()?.take() {
            service.stop();
        }
        Ok(())
    }

    fn credentials(&self) -> Result<Credentials, String> {
        let mut service = self.lock()?;
        Self::check(&mut service)?;
        service.as_ref().map(|running| running.credentials.clone())
            .ok_or_else(|| "Start the local workspace service first".into())
    }

    pub fn connection(&self, resources: &Path) -> Result<Connection, String> {
        let credentials = self.credentials()?;
        Ok(Connection {
            url: credentials.url,
            agent_token: credentials.agent,
            node_path: resources.join("node.exe"),
            mcp_path: resources.join("tools/mcp.mjs"),
        })
    }

    pub fn request(&self, path: &str, method: &str, data: Option<Value>) -> Result<Value, String> {
        if !matches!((method, path), ("GET" | "PUT", "workspace") | ("DELETE", "proposal")) {
            return Err("Unsupported workspace operation".into());
        }
        let credentials = self.credentials()?;
        let uri = format!("{}/api/{path}", credentials.url);
        let mut request = ureq::http::Request::builder().uri(uri).method(method)
            .header("Authorization", format!("Bearer {}", credentials.owner));
        let payload = data.map(|value| value.to_string()).unwrap_or_default();
        if !payload.is_empty() {
            request = request.header("Content-Type", "application/json");
        }
        let configuration = ureq::Agent::config_builder()
            .proxy(None).max_redirects(0).timeout_global(Some(Duration::from_secs(25)))
            .http_status_as_error(false).build();
        let client: ureq::Agent = configuration.into();
        let response = client.run(request.body(payload).map_err(|e| e.to_string())?)
            .map_err(|e| format!("Local workspace request failed: {e}"))?;
        let success = response.status().is_success();
        let body = response.into_body().with_config().limit(15_000_000).read_to_string().map_err(|e| e.to_string())?;
        let result: Value = serde_json::from_str(&body).map_err(|_| "The workspace returned invalid JSON")?;
        if success {
            Ok(result)
        } else {
            Err(result["error"].as_str().unwrap_or("Local workspace request failed").into())
        }
    }
}
