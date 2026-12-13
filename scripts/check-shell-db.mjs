import {shellConfig,shellPool} from '../server/shell/config.js';
import {shellStore} from '../server/shell/store.js';
import {shellFailureLog} from '../server/shell/diagnostics.js';
let pool;
try{const config=shellConfig();pool=shellPool(config);await shellStore({pool,config}).ready();console.log('APP_DATABASE_SCHEMA_VERSION_1_READY');}
catch(error){console.error(shellFailureLog('APP_DATABASE_CHECK_FAILED',error));process.exitCode=1;}
finally{await pool?.end();}
