// ============================================================
// CJH VIDEO EDITOR - React starting point
// This is the first file the browser part of the app runs.
// It loads the styles, then draws the App into the
// <div id="root"> that is in index.html.
// ============================================================

import React from 'react';
import { createRoot } from 'react-dom/client';

import './styles/theme.css';
import './styles/app.css';

import App from './App.jsx';

// ------------------------------------------------------------
// Error screen
// If something crashes while the editor is running, show a
// clear message instead of a blank dark window.
// ------------------------------------------------------------
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('CJH VIDEO EDITOR crashed:', error, info);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="empty-state" style={{ height: '100%', gap: 12 }}>
        <div className="empty-state-title">Something went wrong</div>
        <div style={{ maxWidth: 520 }}>
          The editor hit an unexpected error. Your last autosave is kept safe.
          Click the button below to reload.
        </div>
        <pre
          className="mono text-danger"
          style={{
            maxWidth: 640,
            maxHeight: 160,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            userSelect: 'text'
          }}
        >
          {String(error && error.message ? error.message : error)}
        </pre>
        <button className="btn btn-primary" onClick={() => window.location.reload()}>
          Reload editor
        </button>
      </div>
    );
  }
}

// ------------------------------------------------------------
// Start the app
// ------------------------------------------------------------
createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
