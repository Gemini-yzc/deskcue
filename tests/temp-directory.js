const fs = require('node:fs');
const path = require('node:path');

function createTempDirectory(test, prefix) {
  const root = path.resolve(__dirname, '..', 'tmp');
  fs.mkdirSync(root, { recursive: true });
  const directory = fs.mkdtempSync(path.join(root, prefix));
  test.after(() => {
    if (path.dirname(path.resolve(directory)) !== root) throw new Error('临时目录超出项目的 tmp 目录');
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

module.exports = { createTempDirectory };
