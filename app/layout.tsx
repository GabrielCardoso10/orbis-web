import './globals.css';

export const metadata = {
  title: 'Orbis',
  description: 'Monitoramento Ambiental & Telemetria',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}