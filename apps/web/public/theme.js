// The design the visitor picked: six of them, each with its own room, materials and layout (skins.css). Black greets everyone first.
{
  const kept = localStorage.getItem('clipora.skin');
  const skin = ['black', 'blue', 'beige', 'wine', 'glass', 'night'].includes(kept) ? kept : localStorage.getItem('clipora.theme') === 'dark' ? 'night' : 'black';
  document.documentElement.dataset.skin = skin;
  document.documentElement.dataset.theme = skin === 'night' || skin === 'black' ? 'dark' : 'light';
}
