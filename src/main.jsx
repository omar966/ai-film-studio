import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { useStore } from './store.js';
window.__afs = useStore; // handy for debugging from devtools
import './styles.css';

createRoot(document.getElementById('root')).render(<App />);
