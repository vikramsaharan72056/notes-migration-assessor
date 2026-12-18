import { createApp } from './server.js';

const port = Number(process.env.PORT || 8080);
createApp(process.env.SAMPLES_DIR).listen(port, () => console.log(`Notes Migration Assessor on http://localhost:${port}`));
