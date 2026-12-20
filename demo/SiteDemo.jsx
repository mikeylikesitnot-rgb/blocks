import '../src/site/site.css';
import { Button, StatGrid, StatCard, Badge, SearchIcon, InboxIcon, FileTextIcon, CheckCircleIcon, CopyIcon, StarIcon } from '../src/index.js';
import {
  SiteHeader, Hero, Section, FeatureGrid, LogoStrip, Stats, Testimonials, Pricing, Faq, CtaBand, SiteFooter,
} from '../src/site/index.js';

// A made-up product; every name here is invented for the demo.
const Logo = () => (
  <>
    <span aria-hidden style={{ display: 'inline-grid', placeItems: 'center', width: 28, height: 28, borderRadius: 8, background: 'var(--mk-primary)', color: 'var(--mk-primary-fg)', fontSize: 15, fontWeight: 800 }}>L</span>
    Lotbook
  </>
);

const NAV = [
  {
    label: 'Product',
    groups: [
      { title: 'Run the lot', items: [
        { label: 'Inventory', href: '#features', description: 'Every car, its photos, price and history', icon: <FileTextIcon /> },
        { label: 'Leads', href: '#features', description: 'Calls, texts and forms in one inbox', icon: <InboxIcon /> },
      ] },
      { title: 'Sell more', items: [
        { label: 'Listings', href: '#features', description: 'Post to your site and marketplaces at once', icon: <CopyIcon /> },
        { label: 'Reviews', href: '#reviews', description: 'Ask happy buyers at the right moment', icon: <StarIcon /> },
      ] },
    ],
    footer: <a href="#features">See every feature →</a>,
  },
  { label: 'Resources', items: [
    { label: 'Help center', href: '#faq', description: 'Answers and how-tos' },
    { label: 'Switching guide', href: '#faq', description: 'Bring your cars over in a day' },
  ] },
  { label: 'Pricing', href: '#pricing' },
  { label: 'Customers', href: '#reviews' },
];

const FEATURES = [
  { icon: <FileTextIcon />, title: 'Inventory that keeps itself', text: 'Add a car by VIN and Lotbook fills the rest: trim, options, photos in order and a price from today’s market.', href: '#pricing' },
  { icon: <InboxIcon />, title: 'Every lead in one inbox', text: 'Calls, texts, web forms and marketplace messages land in one list, each tied to the car it’s about.', href: '#pricing' },
  { icon: <CopyIcon />, title: 'List once, post everywhere', text: 'Your website, Facebook and the big marketplaces update together when a price drops or a car sells.' },
  { icon: <SearchIcon />, title: 'Find anything in a second', text: 'Search by stock number, last six of the VIN, a customer’s phone or a note you wrote last spring.' },
  { icon: <CheckCircleIcon />, title: 'Paperwork without the pile', text: 'Deals, title work and signatures move through clear steps, so nothing waits on a sticky note.' },
  { icon: <StarIcon />, title: 'Reviews on autopilot', text: 'A week after delivery, buyers get a friendly ask. Happy ones go to Google; the rest come to you first.' },
];

const PLANS = [
  { id: 'start', name: 'Starter', blurb: 'For one small lot', price: { monthly: '$39', yearly: '$32' },
    features: ['Up to 40 cars', 'Website and Facebook listings', 'Lead inbox', { text: 'Text messages', included: false }, { text: 'Deal paperwork', included: false }],
    cta: { label: 'Start free', href: '#pricing' } },
  { id: 'pro', name: 'Pro', blurb: 'For a busy lot', highlight: true, badge: 'Most popular', price: { monthly: '$89', yearly: '$74' },
    features: ['Up to 200 cars', 'Every marketplace', 'Lead inbox with texting', 'Deal paperwork and e-sign', { text: 'Several locations', included: false }],
    cta: { label: 'Start free', href: '#pricing' } },
  { id: 'group', name: 'Group', blurb: 'For more than one location', price: 'Talk to us',
    features: ['Unlimited cars', 'Several locations', 'Shared inventory', 'A person who knows your setup'],
    cta: { label: 'Book a call', href: '#pricing' } },
];

export function SiteDemo() {
  return (
    <div className="mk-site-demo" style={{ border: '1px solid var(--mk-border)', borderRadius: 'var(--mk-radius-lg)', overflow: 'clip', background: 'var(--mk-bg)' }}>
      <SiteHeader
        brand={<Logo />} brandHref="#top" brandLabel="Lotbook home" nav={NAV} current="#pricing"
        actions={<><Button variant="ghost" href="#faq">Sign in</Button><Button href="#pricing">Start free</Button></>}
      />
      <Hero
        layout="split"
        eyebrow="Dealer software for small lots"
        title="Run your whole lot from one screen"
        lead="Inventory, leads, listings and paperwork in one place, so you spend the day selling cars instead of copying them between websites."
        actions={<><Button size="lg" href="#pricing">Start free for 14 days</Button><Button size="lg" variant="secondary" href="#features">See how it works</Button></>}
        note="No card needed. Bring your cars over in a day."
        media={(
          <div style={{ padding: 16, border: '1px solid var(--mk-border)', borderRadius: 'var(--mk-radius-lg)', background: 'var(--mk-surface)', boxShadow: 'var(--mk-shadow-lg)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <strong>Today on the lot</strong><Badge tone="success">Live</Badge>
            </div>
            <StatGrid cols={2} label="Today">
              <StatCard label="Cars for sale" value={48} />
              <StatCard label="New leads" value={12} delta={20} />
              <StatCard label="Test drives" value={5} />
              <StatCard label="Sold this week" value={7} delta={-8} />
            </StatGrid>
          </div>
        )}
      />
      <Section tone="tint">
        <LogoStrip label="Trusted by 400+ independent dealers" items={['Northline Motors', 'Bluebonnet Auto', 'Red Oak Trucks', 'Lakeside Cars', 'Prairie Wheels'].map((name) => ({ name }))} />
      </Section>
      <Section id="features" eyebrow="Why Lotbook" title="Everything the lot needs, nothing it doesn’t" lead="Six things that used to take six tools.">
        <FeatureGrid items={FEATURES} />
      </Section>
      <Section tone="tint">
        <Stats items={[
          { value: '12,400', label: 'cars sold through Lotbook' },
          { value: '3 min', label: 'average reply to a new lead' },
          { value: '4.9 / 5', label: 'from 380 reviews', note: 'on review sites, 2026' },
        ]} />
      </Section>
      <Section id="reviews" eyebrow="Customers" title="Dealers who made the switch">
        <Testimonials items={[
          { quote: 'We used to post every car three times. Now we post it once and get back to the customers.', name: 'Rosa Delgado', role: 'Owner, Bluebonnet Auto', rating: 5 },
          { quote: 'Leads used to slip through the cracks on Saturdays. Not anymore: they all land in one list.', name: 'Marcus Reed', role: 'Sales manager, Northline Motors', rating: 5 },
          { quote: 'Moving 60 cars over took one afternoon. The photos even kept their order.', name: 'Priya Shah', role: 'General manager, Lakeside Cars', rating: 4 },
        ]} />
      </Section>
      <Section id="pricing" eyebrow="Pricing" title="Simple prices, no setup fee" lead="Every plan starts with 14 free days.">
        <Pricing plans={PLANS} periods={[{ value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly', note: 'Save 18%' }]}
          per={{ monthly: '/month', yearly: '/month, billed yearly' }} />
      </Section>
      <Section id="faq" title="Questions" width="narrow" tone="tint">
        <Faq items={[
          { q: 'Can I cancel any time?', a: 'Yes. Plans are month to month unless you pick yearly, and you keep your data for 90 days after you leave.' },
          { q: 'How do I bring my cars over?', a: 'Send us a spreadsheet or your website address and we import every car with its photos, usually the same day.' },
          { q: 'Does it work on my phone?', a: 'Everything works on a phone, from adding a car with its photos to texting a lead back from the lot.' },
          { q: 'Do you charge per user?', a: 'No. Every plan includes as many people as work at your lot.' },
        ]} />
      </Section>
      <CtaBand title="Ready to run your lot from one screen?" lead="Start free for 14 days. Bring your cars over in an afternoon."
        actions={<><Button size="lg" href="#pricing">Start free</Button><Button size="lg" variant="secondary" href="#faq">Book a demo</Button></>} />
      <SiteFooter
        brand={<Logo />} blurb="Dealer software for small, independent lots. Made in Texas."
        social={[{ label: 'Facebook', href: 'https://example.com/facebook' }, { label: 'YouTube', href: 'https://example.com/youtube' }]}
        columns={[
          { title: 'Product', links: [{ label: 'Inventory', href: '#features' }, { label: 'Leads', href: '#features' }, { label: 'Pricing', href: '#pricing' }] },
          { title: 'Company', links: [{ label: 'About', href: '#top' }, { label: 'Customers', href: '#reviews' }, { label: 'Careers', href: '#top' }] },
          { title: 'Help', links: [{ label: 'Help center', href: '#faq' }, { label: 'Switching guide', href: '#faq' }, { label: 'Contact', href: '#top' }] },
        ]}
        legal="© 2026 Lotbook (a demo; every name here is made up)"
        bottom={[{ label: 'Privacy', href: '#top' }, { label: 'Terms', href: '#top' }]}
      />
    </div>
  );
}
