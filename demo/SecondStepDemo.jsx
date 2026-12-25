import { useState } from 'react';
import { Panel, SecondStepSettings, Segmented } from '../src/index.js';
import { CodeStep, RecoveryCodes, SetupStep } from '../src/SecondStep.jsx';

const SETUP = { secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', uri: 'otpauth://totp/Blocks%20demo%3Aana%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Blocks%20demo' };
const CODES = ['7K2M-9QXR', 'H4TB-WN63', 'P8VD-2JCF', 'YR5G-6MKH', '3XQW-T9BN', 'C7JF-V4PD', 'M2HR-8GYT', 'WK6N-Q3XB', '9DPV-F5JC', 'B8TG-H7RM'];
const nothing = () => {};

export function SecondStepDemo() {
  const [view, setView] = useState('code');
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Panel title="Second sign-in step" subtitle="What LoginPage shows after the password, drawn with made-up data"
        actions={<Segmented label="View" value={view} onChange={setView} items={[{ value: 'code', label: 'Code' }, { value: 'setup', label: 'Set up' }, { value: 'recovery', label: 'Recovery' }]} />}>
        <div style={{ maxWidth: 360, margin: '0 auto' }}>
          {view === 'code' && <CodeStep appName="Blocks demo" onSubmit={nothing} onBack={nothing} />}
          {view === 'setup' && <SetupStep setup={SETUP} onSubmit={nothing} onCancel={nothing} />}
          {view === 'recovery' && <RecoveryCodes codes={CODES} appName="Blocks demo" onDone={nothing} />}
        </div>
      </Panel>
      <Panel title="SecondStepSettings" subtitle="Live once you run npm run example and sign in on the Login tab"><SecondStepSettings appName="Blocks demo" /></Panel>
    </div>
  );
}
