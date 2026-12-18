document.documentElement.dataset.theme = localStorage.getItem('clipora.theme') || 'dark';
{ const p = localStorage.getItem('clipora.palette'); if (p && p !== 'teal') document.documentElement.dataset.palette = p; }
