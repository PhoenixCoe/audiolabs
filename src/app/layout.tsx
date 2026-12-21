import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './kit.css';
import './app.css';

export const metadata: Metadata = { title: 'Room', description: 'Hear a song as if you are in the room where it is played.' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
