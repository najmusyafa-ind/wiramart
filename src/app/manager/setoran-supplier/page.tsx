import { redirect } from 'next/navigation';

export default function ManagerSetoranSupplierRedirect() {
  redirect('/manager/laporan?tab=rekap_supplier');
}
