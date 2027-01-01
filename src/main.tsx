import { createRoot } from 'react-dom/client';
import { deserialize } from './core/project';
import { initFonts } from './fonts';
import { loadFile } from './actions';
import { startupFile } from './platform';
import { loadSession } from './session';
import { replaceDoc, set } from './store';
import { App } from './ui/App';
import './ui/style.css';

const [, session, file] = await Promise.all([initFonts(), loadSession(), startupFile().catch(() => null)]);
if (session) {
  try { replaceDoc(deserialize(session.json), null, session.name, session.saved ?? false); set({ past: [] }); } catch (e) { console.error(e); }
}
createRoot(document.getElementById('root')!).render(<App />);
// After the interface is up, since it may have to ask about unsaved work.
if (file) void loadFile(file);
