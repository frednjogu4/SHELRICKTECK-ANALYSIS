import {readFileSync} from 'node:fs';
import {projectBuildIdentity} from './buildidentitymodel.js';
/** Reading release metadata never opens a runtime store or journal. */
export function readBuildIdentity(path=new URL('../../dist/build.json',import.meta.url)){
 try{return projectBuildIdentity(JSON.parse(readFileSync(path,'utf8')));}catch{return projectBuildIdentity(null);}
}
