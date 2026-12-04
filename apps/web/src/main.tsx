import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-mono/400.css';
import '@fontsource/space-mono/700.css';
import '@fontsource/doto/800.css';
import './styles.css';
import { Join } from './views/Join';
import { RoleView } from './views/RoleView';
import { Stores } from './views/Stores';
import { Board } from './views/Board';
import { Labels } from './views/Labels';
import { Proof } from './views/Proof';

function Route() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/field') return <RoleView role="field" />;
  if (path === '/checker') return <RoleView role="checker" />;
  if (path === '/stores') return <Stores />;
  if (path === '/board') return <Board />;
  if (path === '/labels') return <Labels />;
  if (path === '/proof') return <Proof />;
  return <Join />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Route /></StrictMode>);
