// The page's program did not arrive (a dropped connection): say so with a button, and try again when the connection is back.
window.addEventListener('error', (e) => {
  if (e.target?.tagName !== 'SCRIPT' || !/\/app\.js/.test(e.target.src)) return;
  const ar = document.documentElement.lang !== 'en', box = document.createElement('div'), btn = document.createElement('button');
  box.className = 'alert late'; box.setAttribute('role', 'alert'); btn.className = 'btn sm';
  box.append(ar ? 'النت ضعيف وما كمّلت الصفحة تحميل.' : 'The connection is weak and the page did not finish loading.', btn);
  btn.textContent = ar ? 'حمّلها من جديد' : 'Load it again';
  btn.onclick = () => location.reload();
  document.getElementById('app')?.prepend(box);
  window.addEventListener('online', () => location.reload());
}, true);
