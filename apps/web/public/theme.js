// The new look (pine, light) greets everyone once; whatever a visitor picks after that is kept.
if (localStorage.getItem('clipora.look') !== 'pine') { localStorage.removeItem('clipora.theme'); localStorage.removeItem('clipora.color'); localStorage.setItem('clipora.look', 'pine'); }
document.documentElement.dataset.theme = localStorage.getItem('clipora.theme') || 'light';
{ const p = localStorage.getItem('clipora.color'); if (p && p !== 'pine') document.documentElement.dataset.palette = p; }
