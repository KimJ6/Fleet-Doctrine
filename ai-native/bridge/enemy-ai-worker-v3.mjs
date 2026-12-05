// Production planner Worker. The host owns authority, request stamps and watchdog.
import createModule from './fleet-ai-v3.mjs';
import {planNative} from './native-client.mjs';
import {createPlannerHandler} from './worker-protocol.mjs';
self.onmessage=createPlannerHandler({loadModule:()=>createModule(),planNative,post:message=>self.postMessage(message)});
