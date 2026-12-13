import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";

const EVT = "ks:navigate";

export function navigate(to: string) {
  if (to !== location.pathname + location.search) history.pushState({}, "", to);
  window.dispatchEvent(new Event(EVT));
  window.scrollTo(0, 0);
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    window.addEventListener(EVT, on);
    window.addEventListener("popstate", on);
    return () => {
      window.removeEventListener(EVT, on);
      window.removeEventListener("popstate", on);
    };
  }, []);
  return path;
}

export function Link({ to, onClick, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={click} {...rest} />;
}
