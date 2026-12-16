const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  // backend/ is Python; its virtual environment ships JavaScript that is not ours to lint.
  { ignores: ['dist/*', 'backend/**'] },
]);
