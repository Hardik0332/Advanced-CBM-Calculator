import ReactDOM from 'react-dom/client';
import Root from './Root';
// Bundled rather than fetched from Google, so the app looks the same offline.
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')).render(<Root />);
