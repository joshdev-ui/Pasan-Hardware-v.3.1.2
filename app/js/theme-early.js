// Apply the saved theme before anything paints, so dark mode does not flash white.
try { var t = localStorage.getItem('pasan-theme'); if (t) document.documentElement.dataset.theme = t; } catch (e) { /* storage blocked */ }
