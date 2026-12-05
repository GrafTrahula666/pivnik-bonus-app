import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyRetirementBindingMetadata as verify } from '../scripts/verify-retirement-binding-metadata.mjs';
const SHA = 'a'.repeat(40), run = { id: 12345, run_attempt: 1, head_sha: SHA };
const ts = s => '2026-11-09T14:06:' + String(s).padStart(2, '0') + 'Z';
const names = ['Validate complete runtime retirement audit evidence','Upload runtime retirement audit evidence','Verify uploaded runtime retirement artifact identity and bytes','Upload runtime retirement artifact binding evidence'];
function fixture() {
  const job = {started_at: ts(0), completed_at: '2026-11-09T14:45:00Z',steps:names.map((name,i)=>({name,number:12+i,status:'completed',conclusion:'success',started_at:ts(i*3+1),completed_at:ts(i*3+3)}))};
  const artifacts = ['audit','binding'].map((type,i)=>({id:9002+i,name:'runtime-retirement-'+type+'-12345-1',size_in_bytes:1000,digest:'sha256:'+'c'.repeat(64),archive_download_url:'https://api.github.com/repos/GrafTrahula666/pivnik-bonus-app/actions/artifacts/'+(9002+i)+'/zip',expired:false,created_at:ts(i?11:5),updated_at:ts(i?11:5),workflow_run:{id:12345,repository_id:1304466389,head_branch:'main',head_sha:SHA}}));
  return {job,artifacts};
}
test('valid metadata',()=>{const {job,artifacts}=fixture();verify(artifacts,run,job,21);});
const cases=[
 ['missing binding',f=>f.artifacts.pop()],['missing audit',f=>f.artifacts.shift()],['duplicate name',f=>f.artifacts.push({...f.artifacts[1],id:9004})],['duplicate id',f=>f.artifacts.push({...f.artifacts[1],name:'other'})],['stale attempt',f=>f.artifacts[1].name='runtime-retirement-binding-12345-2'],['wrong SHA',f=>f.artifacts[1].workflow_run.head_sha='b'.repeat(40)],['wrong repository',f=>f.artifacts[1].workflow_run.repository_id=7],['wrong run',f=>f.artifacts[1].workflow_run.id=7],['wrong branch',f=>f.artifacts[1].workflow_run.head_branch='feature'],['expired',f=>f.artifacts[1].expired=true],['missing digest',f=>delete f.artifacts[1].digest],['oversized',f=>f.artifacts[1].size_in_bytes=1048577],['redirect URL',f=>f.artifacts[1].archive_download_url='https://example.invalid'],['created before upload',f=>f.artifacts[1].created_at=ts(8)],['updated after upload',f=>f.artifacts[1].updated_at=ts(13)],['reversed timestamps',f=>f.artifacts[1].updated_at=ts(10)],['missing stage',f=>f.job.steps.splice(2,1)],['skipped stage',f=>f.job.steps[2].conclusion='skipped'],['failed upload',f=>f.job.steps[3].conclusion='failure'],['duplicate stage',f=>f.job.steps.push(f.job.steps[3])],['out of order',f=>f.job.steps[2].number=12],['after rules',f=>f.job.steps[3].number=21],['overlapping stage',f=>f.job.steps[2].started_at=ts(5)],['missing job timestamp',f=>delete f.job.started_at],['invalid timestamp',f=>f.artifacts[1].created_at='2026-02-31T14:06:11Z']
];
for(const [name,mutate] of cases)test(name,()=>{const f=fixture();mutate(f);assert.throws(()=>verify(f.artifacts,run,f.job,21),/GitHub retirement binding/);});
