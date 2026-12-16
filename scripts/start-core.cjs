/**
 * Starts Platform.Bible (`npm run start` in paranext-core) from paranext-core's real folder.
 *
 * The core folder is `../paranext-core`, or `PARANEXT_CORE_DIR` if set. When that path is a
 * junction or symbolic link, the core is started from the folder it points to: started through the
 * link, the renderer's webpack dev server answers 404 for every file, and the app shows "Cannot GET
 * /index.html".
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const linkedDir =
  process.env.PARANEXT_CORE_DIR || path.join(__dirname, '..', '..', 'paranext-core');
const coreDir = fs.realpathSync.native(linkedDir);

const child = spawn('npm', ['run', 'start'], { cwd: coreDir, stdio: 'inherit', shell: true });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
