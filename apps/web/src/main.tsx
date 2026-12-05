import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/geist-mono';
import './styles.css';
import { Join } from './views/Landing';
import { RoleView } from './views/RoleView';
import { Stores } from './views/Stores';
import { Board } from './views/Board';
import { Labels } from './views/Labels';
import { Proof } from './views/Proof';
import { Report } from './views/Report';
import { Demo } from './views/Demo';
import { Try } from './views/Try';

function Route() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/field') return <RoleView role="field" />;
  if (path === '/checker') return <RoleView role="checker" />;
  if (path === '/stores') return <Stores />;
  if (path === '/board') return <Board />;
  if (path === '/labels') return <Labels />;
  if (path === '/proof') return <Proof />;
  if (path === '/demo') return <Demo />;
  if (path === '/try') return <Try />;
  if (path === '/report') return <Report />;
  return <Join />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Route /></StrictMode>);
