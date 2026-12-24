/**
 * Environment for the programs the app starts (ffmpeg, yt-dlp, pdftotext, unzip, pip).
 * They read files and pages made by strangers, so they never receive the app's own secrets (database, storage, AI keys).
 */
const KEEP = [
  'PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ', 'FONTCONFIG_PATH', 'FONTCONFIG_FILE',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE', 'NODE_EXTRA_CA_CERTS',
];
export const childEnv = (from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv =>
  Object.fromEntries(KEEP.filter((k) => from[k] !== undefined).map((k) => [k, from[k]])) as NodeJS.ProcessEnv;
