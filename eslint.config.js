// Confere erros de código: nome digitado errado, variável esquecida, coisa que nunca roda.
// Não opina sobre estilo. Para rodar: npm run lint
const fs = require('fs');
const js = require('@eslint/js');
const globals = require('globals');

// código dentro das páginas .html, mantendo o número das linhas
const inHtml = {
  preprocess: text => [...text.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m, i) => ({
    text: text.slice(0, m.index + 8).replace(/[^\n]/g, '') + m[1], filename: i + '.js'
  })),
  postprocess: messages => messages.flat()
};

// Os arquivos de ui/js/ dividem o mesmo escopo: o que um cria, os outros usam
const shared = {};
const scripts = fs.readdirSync('ui/js').map(f => fs.readFileSync('ui/js/' + f, 'utf8'));
for (const code of [...scripts, inHtml.preprocess(fs.readFileSync('ui/host.html', 'utf8'))[0].text]) {
  for (const [, name] of code.matchAll(/^(?:async )?function (\w+)/gm)) shared[name] = 'writable';
  // "let a = null, b = 0;" cria os dois
  for (const [, line] of code.matchAll(/^(?:const|let) (.*)/gm)) {
    for (const [, name] of line.matchAll(/(?:^|, )([\w$]+)(?= =|;|,)/g)) shared[name] = 'writable';
  }
}

module.exports = [
  { ignores: ['dist/', 'testes/', 'node_modules/'] },
  js.configs.recommended,
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none' }]
    }
  },
  { files: ['**/*.js'], languageOptions: { sourceType: 'commonjs', globals: globals.node } },
  { files: ['preload.js'], languageOptions: { globals: globals.browser } },
  {
    files: ['ui/js/*.js', 'ui/host.html/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...shared, savedSettings: 'readonly', screenCapture: 'readonly' } },
    rules: { 'no-redeclare': ['error', { builtinGlobals: false }], 'no-unused-vars': ['error', { vars: 'local', args: 'after-used', caughtErrors: 'none' }] }
  },
  { files: ['ui/viewer.html/*.js'], languageOptions: { sourceType: 'script', globals: globals.browser } },
  { files: ['ui/*.html'], processor: inHtml }
];
