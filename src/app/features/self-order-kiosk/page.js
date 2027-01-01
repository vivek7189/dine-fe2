import SelfOrderKioskClient from './SelfOrderKioskClient';

export const dynamic = 'force-static';
export const revalidate = false;

const TITLE = 'Self-Order Kiosk for Restaurants & Cafés — Any Tablet | DineOpen';
const DESCRIPTION = 'Turn any tablet or touch screen into a self-order kiosk. Guests pick dine-in or takeaway, order from your menu and pay at the counter or scan a QR to pay on their phone. Orders go straight to your POS and kitchen. No special hardware.';
const URL = 'https://www.dineopen.com/features/self-order-kiosk';

export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: 'self order kiosk, restaurant kiosk, self service kiosk software, tablet ordering kiosk, QSR kiosk, cafe self ordering, kiosk POS, touch screen ordering, self checkout restaurant',
  openGraph: {
    title: 'Self-Order Kiosk for Restaurants & Cafés | DineOpen',
    description: 'Any tablet becomes a self-order kiosk. Guests order and pay themselves; orders reach your POS and kitchen.',
    url: URL,
    siteName: 'DineOpen',
    type: 'website',
    images: [{ url: 'https://www.dineopen.com/images/kiosk/kiosk-menu.webp', width: 1280, height: 800, alt: 'DineOpen self-order kiosk menu screen' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Self-Order Kiosk for Restaurants & Cafés | DineOpen',
    description: 'Any tablet becomes a self-order kiosk. Guests order and pay themselves; orders reach your POS and kitchen.',
  },
  alternates: { canonical: URL },
};

const FAQS = [
  { q: 'Do I need to buy a special kiosk machine?', a: 'No. Any tablet or touch screen with a web browser works: an Android tablet, an iPad, a Windows touch screen or an all-in-one kiosk you already have. Put it on a stand at the entrance or the counter.' },
  { q: 'How do I set it up?', a: 'Open dineopen.com/tv on the tablet. It shows a code and a QR. Scan the QR with your phone (logged in to DineOpen), choose "Self-order kiosk", pick your options and tap Pair. The tablet turns into your kiosk by itself. Nothing to type on the tablet.' },
  { q: 'How do guests pay?', a: 'You choose: at the counter, online, or both. With "at the counter" the guest gets an order number and pays the cashier. With online payment the kiosk shows a QR; the guest scans it and pays on their own phone by UPI or card, and the order is placed as soon as the payment is confirmed. Online payment on the kiosk uses your own Razorpay account (India).' },
  { q: 'Can the kitchen wait until the guest has paid?', a: 'Yes. Set "Counter orders go to the kitchen" to "After they pay". The order waits on your POS until the cashier takes the money and taps Accept. Orders paid online on the kiosk go to the kitchen straight away.' },
  { q: 'Where do kiosk orders show up?', a: 'Like any other order: on your POS, the kitchen display and the KOT printer, with the same prices, taxes and stock. They are marked "Kiosk" in Order History, and the guest\'s order number shows on the token display when it is ready.' },
  { q: 'What if a guest walks away halfway?', a: 'After a short time with no taps the kiosk asks "Still there?" and then goes back to the welcome screen with an empty cart, ready for the next guest. You choose how long it waits.' },
  { q: 'Can guests leave the kiosk or change settings?', a: 'No. Settings live in your DineOpen dashboard (More → TV Screens). On the kiosk, staff hold the logo for 3 seconds and enter your PIN to reload it, leave full screen or unpair it. For a fully locked tablet, use Android screen pinning or iPad Guided Access.' },
  { q: 'Does it cost extra?', a: 'The kiosk is part of DineOpen. You can pair several kiosks, menu boards and kitchen screens to the same restaurant.' },
];

export default function SelfOrderKioskPage() {
  const app = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'DineOpen Self-Order Kiosk',
    description: DESCRIPTION,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web (any tablet or touch screen browser)',
    url: URL,
    featureList: ['Dine-in or takeaway choice', 'Touch menu with photos and sizes', 'Pay at the counter or scan-to-pay QR', 'Order number for the guest', 'Orders straight to POS and kitchen', 'Idle reset and staff PIN'],
  };
  const faq = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQS.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(app) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faq) }} />
      <SelfOrderKioskClient faqs={FAQS} />
    </>
  );
}
