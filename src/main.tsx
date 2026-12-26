import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { forgetDesk } from './data/keep';
import './styles.css';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/convert/sw.js').catch(() => undefined);
  });
}

/** When something goes wrong while drawing, there is still a way out. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="failed" role="alert">
        <h1>Something went wrong</h1>
        <p>Your saved setups are safe. Reloading usually fixes it. If it keeps happening, close the open files and add them again.</p>
        <div className="buttons">
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>Reload</button>
          <button type="button" className="btn" onClick={() => void forgetDesk().then(() => location.reload())}>Close every file</button>
        </div>
      </main>
    );
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Guard><App /></Guard>
  </StrictMode>,
);
