/** The whole app runs in the browser, so it is exported as plain files. */
// A project site on GitHub Pages lives under /<repo>/, so the website build is told where it will sit.
const base = (process.env.PAGES_BASE_PATH || '').replace(/\/$/, '');
const config = { output: 'export', trailingSlash: true, reactStrictMode: true, basePath: base, env: { NEXT_PUBLIC_BASE_PATH: base } };
export default config;
