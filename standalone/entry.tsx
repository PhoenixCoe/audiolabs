import { createRoot } from 'react-dom/client';
import App from '../src/components/App';
import '../src/app/kit.css';
import '../src/app/app.css';

createRoot(document.getElementById('root')!).render(<App />);
