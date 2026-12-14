import "./globals.css";

export const metadata = {
  title: "BOT RENNN Admin",
  description: "Panel administrasi BOT RENNN"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}