document.documentElement.dataset.theme = localStorage.getItem('clipora.theme') || 'dark';
{ const p = localStorage.getItem('clipora.color'); if (p && p !== 'navy') document.documentElement.dataset.palette = p; }
