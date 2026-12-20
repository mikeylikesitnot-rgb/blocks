/* @mn/blocks/site: sections for public pages (landing, pricing, product pages).
   Load @mn/blocks/site.css after tokens.css and kit.css. Every part renders as plain
   semantic HTML (server rendering works); only SiteHeader's menus need script. */
export { Section, SiteLink } from './Section.jsx';
export { SiteHeader } from './SiteHeader.jsx';
export { SiteFooter } from './SiteFooter.jsx';
export { Hero } from './Hero.jsx';
export { FeatureGrid } from './FeatureGrid.jsx';
export { LogoStrip } from './LogoStrip.jsx';
export { Stats } from './Stats.jsx';
export { Testimonials } from './Testimonials.jsx';
export { Pricing, PRICING_PERIODS } from './Pricing.jsx';
export { Faq } from './Faq.jsx';
export { CtaBand } from './CtaBand.jsx';
