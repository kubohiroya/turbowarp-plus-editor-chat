// SPDX-License-Identifier: MPL-2.0
import {start} from './server.js';
console.log(`Open ${(await start(8620, process.env.ENCRYPTION)).origin} in two browser profiles.`);
