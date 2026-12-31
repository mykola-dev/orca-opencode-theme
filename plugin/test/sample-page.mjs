/** A page shaped like Orca 1.4.326's index.html. */
export const page = ({ title = 'Orca', policy = "img-src 'self' data:", build = 'D_j2bpTi', hints = 107 } = {}) => `<!doctype html>
<html class="native-shell">
  <head>
    <meta charset="UTF-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="${policy}"
    />
    <title>${title}</title>
    <!-- CSP is relaxed during development -->
    <script type="module" crossorigin src="./assets/index-${build}.js"></script>
${Array.from({ length: hints }, (_, i) => `    <link rel="modulepreload" crossorigin href="./assets/chunk-${i}-${build}.js">\n`).join('')}    <link rel="stylesheet" crossorigin href="./assets/client-${build}.css">
  </head>

  <body>
    <div id="root"></div>
  </body>
</html>
`
