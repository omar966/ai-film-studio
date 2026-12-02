import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { useStore } from './store.js';
window.__afs = useStore; // handy for debugging from devtools
import('./three/thumbs.js').then((m) => { window.__afsRender = m.renderFrame; });
import './styles.css';

createRoot(document.getElementById('root')).render(<App />);
