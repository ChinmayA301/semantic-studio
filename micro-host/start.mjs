import { resolve } from 'node:path';
import { openHost } from './service.mjs';
const { server } = openHost({
  path: resolve(process.env.MICRO_HOST_DB || 'work/micro-host/apps.sqlite'),
  token: process.env.MICRO_HOST_TOKEN,
});
const bind = process.env.MICRO_HOST_BIND || '127.0.0.1';
server.listen(Number(process.env.PORT || 4747), bind, () => {
  console.log('Micro-app host listening at ' + bind + ':' + server.address().port);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
