import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root=fileURLToPath(new URL('../../',import.meta.url));
export const v1Revision='388eb4de4f3efbf8186b915d7c0cf3aab964b802';
const git=(args,cwd=root,input)=>execFileSync('git',args,{cwd,input,maxBuffer:16*1024*1024});
export const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');

export function benchmarkVersions(baseline=v1Revision) {
  const revision=git(['rev-parse','--verify',baseline+'^{commit}']).toString().trim();
  if(revision!==v1Revision)throw new Error('The pinned V2 patch requires V1 revision '+v1Revision);
  const scratch=mkdtempSync(join(tmpdir(),'ohmwork-auto-clean-'));
  const files=git(['ls-tree','-r','--name-only',revision,'core']).toString().trim().split(/\r?\n/)
    .filter(file=>/^core\/[a-z0-9-]+\.mjs$/.test(file));
  const dirs=[];
  const close=()=>{
    for(const dir of dirs) {
      for(const file of [...files,'core/auto-clean-conventions.mjs']) {
        const target=join(dir,file);
        if(existsSync(target))unlinkSync(target);
      }
      rmdirSync(join(dir,'core'));
      rmdirSync(dir);
    }
    rmdirSync(scratch);
  };
  try {
    const versions={};
    for(const version of ['v1','v2']) {
      const dir=join(scratch,version);
      mkdirSync(join(dir,'core'),{recursive:true});
      dirs.push(dir);
      for(const file of files)writeFileSync(join(dir,file),git(['show',`${revision}:${file}`]));
      if(version==='v2') {
        const patch=readFileSync(new URL('references/v2.patch',import.meta.url),'utf8').replaceAll('\r\n','\n');
        git(['-c','core.autocrlf=false','apply','--whitespace=nowarn','-'],dir,patch);
        const recorded=JSON.parse(readFileSync(new URL('results.json',import.meta.url),'utf8'));
        if(hash(join(dir,'core/auto-clean.mjs'))!==recorded.optimizerSha256||
           hash(join(dir,'core/auto-clean-conventions.mjs'))!==recorded.conventionsSha256)throw new Error('V2 source does not match its published run');
      }
      versions[version]=join(dir,'core/auto-clean.mjs');
    }
    versions.v21=join(root,'core/auto-clean.mjs');
    return {versions,revision,close};
  } catch(error) {
    close();
    throw error;
  }
}
