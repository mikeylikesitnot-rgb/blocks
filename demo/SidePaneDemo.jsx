import { useState } from 'react';
import { Button, Panel, SidePane, SidePaneLayout, Textarea } from '../src/index.js';

/** SidePane: a chat-style pane beside a page. Docked from 1024px, full screen below. */
export function SidePaneDemo() {
  const [open, setOpen] = useState(true);
  const [text, setText] = useState('');
  const [msgs, setMsgs] = useState(['Is this built?', 'Built — live since Nov 15.']);
  const send = () => { if (text.trim()) { setMsgs((m) => [...m, text.trim()]); setText(''); } };
  return (
    <Panel flush style={{ overflow: 'hidden' }}>
      <div style={{ height: 520 }}>
        <SidePaneLayout pane={(
          <SidePane open={open} onClose={() => setOpen(false)} title="Chat about PH-049" subtitle="3 chats"
            resizable persistKey="demo.sidepane" actions={<Button variant="secondary" size="sm">New chat</Button>}
            footer={(
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <Textarea aria-label="Message" rows={1} style={{ minHeight: 40 }} value={text} onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
                <Button onClick={send}>Send</Button>
              </div>
            )}>
            <div style={{ padding: 16, display: 'grid', gap: 12 }}>
              {msgs.map((m, i) => <p key={i} style={{ margin: 0 }}>{m}</p>)}
            </div>
          </SidePane>
        )}>
          <div style={{ padding: 24, display: 'grid', gap: 12, maxWidth: 640 }}>
            <h2 style={{ margin: 0 }}>Ask about a feature</h2>
            <p style={{ margin: 0 }}>The page stays usable while the pane is open: no backdrop, no focus trap. Drag the pane's edge to resize; Esc inside it closes it.</p>
            <div><Button onClick={() => setOpen((o) => !o)}>{open ? 'Close chat' : 'Open chat'}</Button></div>
          </div>
        </SidePaneLayout>
      </div>
    </Panel>
  );
}
