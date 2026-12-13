import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Marginbite · Gestión de cocina',
  description: 'Plataforma de gestión para restaurantes y hostelería',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/logos/ICON_GREEN.svg',
    apple: '/logos/ICON_GREEN.png',
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  )
}
