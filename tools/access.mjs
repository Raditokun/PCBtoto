import { randomBytes, timingSafeEqual } from 'node:crypto';

const tokenPattern = /^[a-f\d]{64}$/i;

export function workspaceAccess() {
  function token(name) {
    const value = process.env[name] ?? randomBytes(32).toString('hex');
    if (!tokenPattern.test(value)) throw new Error(`${name} must be a 64-digit hexadecimal token`);
    return value;
  }
  const owner = token('OHMWORK_OWNER_TOKEN');
  const agent = token('OHMWORK_AGENT_TOKEN');
  if (owner === agent) throw new Error('Use separate owner and agent tokens');
  const ownerBytes = Buffer.from(owner);
  const agentBytes = Buffer.from(agent);
  return {
    owner, agent,
    role(header) {
      const value = /^Bearer ([a-f\d]{64})$/i.exec(header ?? '')?.[1];
      if (!value) return null;
      const candidate = Buffer.from(value);
      if (timingSafeEqual(candidate,ownerBytes)) return 'owner';
      if (timingSafeEqual(candidate,agentBytes)) return 'agent';
      return null;
    }
  };
}

export async function workspaceRequest(base,path,method='GET',data) {
  const url = new URL(path,base);
  const local = ['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('Use HTTPS or a localhost workspace URL');
  const token = process.env.OHMWORK_TOKEN;
  if (!token || !tokenPattern.test(token)) throw new Error('Set OHMWORK_TOKEN to the workspace owner or agent token');
  const headers = {Authorization:`Bearer ${token}`,...(data===undefined?{}:{'Content-Type':'application/json'})};
  const response = await fetch(url,{method,headers,body:data===undefined?undefined:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(25000)});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`);
  return result;
}
