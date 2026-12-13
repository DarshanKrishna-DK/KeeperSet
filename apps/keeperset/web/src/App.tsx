import { Footer, Header } from "./ui.tsx";
import { usePath } from "./router.tsx";
import { Landing } from "./pages/Landing.tsx";
import { StudioPage } from "./pages/Studio.tsx";
import { EventPage } from "./pages/Event.tsx";
import { GalleryPage } from "./pages/Gallery.tsx";
import { BillingPage } from "./pages/Billing.tsx";

export function App() {
  const path = usePath();
  const g = path.match(/^\/g\/([^/]+)\/?$/);
  if (g) return <GalleryPage token={g[1]} />;
  let page;
  const ev = path.match(/^\/events\/([^/]+)\/?$/);
  if (path === "/") page = <Landing />;
  else if (path.replace(/\/$/, "") === "/studio") page = <StudioPage />;
  else if (ev) page = <EventPage key={ev[1]} id={ev[1]} />;
  else if (path.replace(/\/$/, "") === "/billing") page = <BillingPage />;
  else page = <Landing />;
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-full focus:bg-white focus:px-4 focus:py-2">Skip to content</a>
      <Header />
      <main id="main">{page}</main>
      <Footer />
    </>
  );
}
