import type { Metadata } from "next";
import type { ReactNode } from "react";

import { ClassroomProviders } from "@/classroom/components/ClassroomProviders";

export const metadata: Metadata = {
  title: "CriptoClase - Consola docente",
  description: "Administra tus clases, premios y pedidos con tu billetera",
};

export default function ClassroomLayout({ children }: { children: ReactNode }) {
  return <ClassroomProviders>{children}</ClassroomProviders>;
}
