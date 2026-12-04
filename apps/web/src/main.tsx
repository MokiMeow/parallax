import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import './styles.css';
import { Join } from './views/Join';
import { RoleView } from './views/RoleView';
import { Stores } from './views/Stores';
import { Board } from './views/Board';
import { Labels } from './views/Labels';

function Route() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/field') return <RoleView role="field" />;
  if (path === '/checker') return <RoleView role="checker" />;
  if (path === '/stores') return <Stores />;
  if (path === '/board') return <Board />;
  if (path === '/labels') return <Labels />;
  return <Join />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Route /></StrictMode>);
