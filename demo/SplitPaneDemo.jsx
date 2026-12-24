import { useState } from 'react';
import { Panel, SplitPane, SplitPaneToggle } from '../src/index.js';

const CHATS = ['Table column visibility', 'Vendor field', 'Android app', 'Website logo'];

/** SplitPane: a list and its content with a divider to drag; the content is an iframe, which must not swallow the drag. */
export function SplitPaneDemo() {
  const [on, setOn] = useState(CHATS[0]);
  return (
    <Panel flush style={{ overflow: 'hidden' }}>
      <div style={{ height: 480 }}>
        <SplitPane persistKey="demo.split" sideLabel="Chats" minWidth={180} maxWidth={480} defaultWidth={260} minMain={140} side={(
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 8 }}>
              <strong>Chats</strong><SplitPaneToggle hideLabel="Hide chats" />
            </div>
            <div style={{ overflowY: 'auto', display: 'grid' }}>
              {CHATS.map((c) => (
                <button key={c} type="button" className={`mk-nav-item${c === on ? ' mk-nav-item-active' : ''}`} aria-current={c === on || undefined} onClick={() => setOn(c)}>{c}</button>
              ))}
            </div>
          </>
        )}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 8, minHeight: 48 }}>
            <SplitPaneToggle showLabel="Show chats" /><strong>{on}</strong>
          </div>
          <iframe title="Chat" style={{ flex: 1, border: 0, background: '#fff' }} srcDoc="<p style='font-family:sans-serif;padding:16px'>An embedded page: drag the divider across it.</p>" />
        </SplitPane>
      </div>
    </Panel>
  );
}
