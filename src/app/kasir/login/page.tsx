'use client';

import { useState, useId, useEffect, useMemo, useCallback, useSyncExternalStore } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  LogIn, AlertCircle, User, Hash, GraduationCap, CheckCircle2,
  Clock, Calendar, UserCheck, ChevronRight, RefreshCw,
  ShoppingBag, Package, ShieldCheck, HeartHandshake, ShoppingCart, Boxes,
  Lock, KeyRound, Eye, EyeOff, X
} from 'lucide-react';

type ShiftPersonnel = {
  scheduleId: string;
  orderInSlot: number;
  employeeId: string | null;
  fullName: string | null;
  nim: string | null;
  programStudi: string | null;
  defaultJabatan: string | null;
  hasPin?: boolean;
  attendance: {
    isAttended: boolean;
    isClockedOut?: boolean;
    status?: string;
    clockInTime?: string | null;
    clockOutTime?: string | null;
    lateMinutes?: number;
    roleTask?: string | null;
    notes?: string | null;
  };
};

type ShiftGroup = {
  slotStart: string;
  slotEnd: string;
  label: string;
  defaultScheduleId?: string;
  isCurrent: boolean;
  coordinator: string | null;
  personnel: ShiftPersonnel[];
};

type EmployeeDirectoryItem = {
  id: string;
  fullName: string;
  nim: string;
  programStudi: string;
  jabatan: string;
  hasPin: boolean;
};

type PresensiData = {
  hari: string;
  tanggal: string;
  jamSekarang: string;
  toleransiMenit: number;
  shifts: ShiftGroup[];
  allEmployees?: EmployeeDirectoryItem[];
};

type RoleOption = 'Kasir' | 'Gudang' | 'CS Pelayan' | 'Admin Shift';
type SelfIzinCategory = 'SAKIT' | 'KULIAH' | 'ACARA' | 'LAINNYA';

const SELF_IZIN_OPTIONS: ReadonlyArray<{ value: SelfIzinCategory; label: string }> = [
  { value: 'SAKIT', label: 'Sakit' },
  { value: 'KULIAH', label: 'Kuliah' },
  { value: 'ACARA', label: 'Acara' },
  { value: 'LAINNYA', label: 'Lainnya' },
];

const PIN_DIGIT_REGEX = /^\d{6,8}$/;

function normalizeNim(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function sanitizePinInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, 8);
}

type MatchedEmployeeProfile = {
  fullName: string;
  nim: string;
  programStudi: string;
  hasPin: boolean;
};

function findEmployeeByNormalizedNim(
  presensiData: PresensiData | null,
  normalizedNim: string,
): MatchedEmployeeProfile | null {
  if (!normalizedNim || !presensiData) return null;

  const fromAll = presensiData.allEmployees?.find(
    (emp) => normalizeNim(emp.nim) === normalizedNim,
  );
  if (fromAll) {
    return {
      fullName: fromAll.fullName,
      nim: fromAll.nim,
      programStudi: fromAll.programStudi,
      hasPin: fromAll.hasPin,
    };
  }

  for (const shiftGroup of presensiData.shifts) {
    const fromShift = shiftGroup.personnel.find(
      (person) => person.nim && normalizeNim(person.nim) === normalizedNim,
    );
    if (fromShift && fromShift.nim) {
      return {
        fullName: fromShift.fullName ?? '',
        nim: fromShift.nim,
        programStudi: fromShift.programStudi ?? '',
        hasPin: Boolean(fromShift.hasPin),
      };
    }
  }

  return null;
}

const subscribeNoop = () => () => {};

function getIsDemoSnapshot(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('demo') === '1' || params.get('demo') === 'true';
}

async function requestPresensi(signal?: AbortSignal) {
  const res = await fetch('/api/kasir/presensi-hari-ini', { signal });
  return (await res.json()) as { success: boolean; data?: PresensiData; error?: string };
}

export default function KasirLoginPage() {
  const router = useRouter();
  const nameId = useId();
  const nimId = useId();
  const prodiId = useId();
  const pinId = useId();
  const newPinId = useId();
  const confirmPinId = useId();
  const izinPinId = useId();
  const izinNimId = useId();
  const izinNameId = useId();
  const izinProdiId = useId();
  const izinNewPinId = useId();
  const izinConfirmNewPinId = useId();
  const izinNotesId = useId();

  // Tab State: 'presensi' = Kiosk Presensi Semua Orang, 'pos' = Login Kasir POS
  const [activeTab, setActiveTab] = useState<'presensi' | 'pos'>('presensi');

  // Form State (POS Login — Adaptif Opsi B1: NIM+PIN vs Soft Transition)
  const [form, setForm] = useState({ fullName: '', nim: '', programStudi: '' });
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [wantSetupPin, setWantSetupPin] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [showNewPin, setShowNewPin] = useState(false);
  const [forcedPinRequiredNim, setForcedPinRequiredNim] = useState<string | null>(null);
  const [forcedNoPinNim, setForcedNoPinNim] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Presensi State
  const [presensiData, setPresensiData] = useState<PresensiData | null>(null);
  const [loadingPresensi, setLoadingPresensi] = useState(true);
  const [presensiError, setPresensiError] = useState<string | null>(null);
  const [presensiSuccessMsg, setPresensiSuccessMsg] = useState<string | null>(null);

  // Selected employee for presensi modal / inline action
  const [selectedPerson, setSelectedPerson] = useState<ShiftPersonnel | null>(null);
  const [selectedShiftGroup, setSelectedShiftGroup] = useState<ShiftGroup | null>(null);
  const [selectedRole, setSelectedRole] = useState<RoleOption>('Kasir');
  const [submittingPresensi, setSubmittingPresensi] = useState(false);
  const [clockingOutKey, setClockingOutKey] = useState<string | null>(null);

  // Modal Absen Pengganti (Badal lintas hari / shift tambahan)
  const [showBadalModal, setShowBadalModal] = useState(false);
  const [badalEmployeeId, setBadalEmployeeId] = useState('');
  const [badalScheduleId, setBadalScheduleId] = useState('');
  const [badalRole, setBadalRole] = useState<RoleOption>('Kasir');
  const [badalNote, setBadalNote] = useState('');
  const [badalSearch, setBadalSearch] = useState('');

  // Modal Pengajuan Izin / Sakit Mandiri (PIN-verified + buat PIN perdana)
  const [izinPerson, setIzinPerson] = useState<ShiftPersonnel | null>(null);
  const [izinCategory, setIzinCategory] = useState<SelfIzinCategory>('SAKIT');
  const [izinPin, setIzinPin] = useState('');
  const [showIzinPin, setShowIzinPin] = useState(false);
  const [izinVerifyNim, setIzinVerifyNim] = useState('');
  const [izinVerifyName, setIzinVerifyName] = useState('');
  const [izinVerifyProdi, setIzinVerifyProdi] = useState('');
  const [izinNewPin, setIzinNewPin] = useState('');
  const [izinConfirmNewPin, setIzinConfirmNewPin] = useState('');
  const [showIzinNewPin, setShowIzinNewPin] = useState(false);
  const [izinNotes, setIzinNotes] = useState('');
  const [izinError, setIzinError] = useState<string | null>(null);
  const [submittingIzin, setSubmittingIzin] = useState(false);

  const closeIzinModal = useCallback(() => {
    setIzinPerson(null);
    setIzinPin('');
    setShowIzinPin(false);
    setIzinVerifyNim('');
    setIzinVerifyName('');
    setIzinVerifyProdi('');
    setIzinNewPin('');
    setIzinConfirmNewPin('');
    setShowIzinNewPin(false);
    setIzinNotes('');
    setIzinError(null);
  }, []);

  useEffect(() => {
    if (!izinPerson) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submittingIzin) {
        closeIzinModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [izinPerson, submittingIzin, closeIzinModal]);

  // Deteksi kuota peran di shift yang sedang dipilih:
  // Admin Kasir & Kasir: Maksimal 1 orang per shift (laci/otorisasi tunggal).
  // Gudang & CS Pelayan: Fleksibel / Boleh > 1 orang (unlimited).
  const takenRolesInCurrentShift = useMemo(() => {
    if (!selectedShiftGroup) return { kasirOccupant: null, adminOccupant: null };
    let kasirOccupant: string | null = null;
    let adminOccupant: string | null = null;

    for (const person of selectedShiftGroup.personnel) {
      if (person.attendance.isAttended && person.employeeId !== selectedPerson?.employeeId) {
        const roleTask = person.attendance.roleTask ?? '';
        const notes = person.attendance.notes ?? '';
        if (roleTask === 'Kasir' || notes.includes('Peran: Kasir')) {
          kasirOccupant = person.fullName ?? 'Rekan Kasir';
        }
        if (
          roleTask === 'Admin Shift' ||
          roleTask === 'Ketua Admin' ||
          notes.includes('Peran: Admin Shift') ||
          notes.includes('Peran: Ketua Admin')
        ) {
          adminOccupant = person.fullName ?? 'Rekan Admin Shift';
        }
      }
    }
    return { kasirOccupant, adminOccupant };
  }, [selectedShiftGroup, selectedPerson]);

  // Fetch presensi hari ini (untuk refresh manual pasca-aksi)
  async function loadPresensi() {
    setLoadingPresensi(true);
    setPresensiError(null);
    try {
      const json = await requestPresensi();
      if (json.success && json.data) {
        setPresensiData(json.data);
      } else {
        setPresensiError(json.error ?? 'Gagal memuat jadwal hari ini.');
      }
    } catch {
      setPresensiError('Koneksi terputus. Pastikan server aktif.');
    } finally {
      setLoadingPresensi(false);
    }
  }

  // Demo Mode State (SSR-safe via useSyncExternalStore; aktif hanya dengan ?demo=1 / ?demo=true)
  const isDemoMode = useSyncExternalStore(subscribeNoop, getIsDemoSnapshot, () => false);

  useEffect(() => {
    const controller = new AbortController();

    requestPresensi(controller.signal)
      .then((json) => {
        if (controller.signal.aborted) return;
        setPresensiError(null);
        if (json.success && json.data) {
          setPresensiData(json.data);
        } else {
          setPresensiError(json.error ?? 'Gagal memuat jadwal hari ini.');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPresensiError('Koneksi terputus. Pastikan server aktif.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingPresensi(false);
        }
      });

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const fromParam = params.get('from');
      if (fromParam && fromParam.includes('gudang')) {
        const isDemo = getIsDemoSnapshot();
        Promise.resolve().then(() => {
          if (controller.signal.aborted) return;
          setActiveTab('pos');
          if (isDemo) {
            setForm({
              fullName: 'Khalila Sevina Nurani',
              nim: '02601011',
              programStudi: 'Manajemen',
            });
          }
        });
      }
    }

    return () => controller.abort();
  }, []);

  const normalizedInputNim = normalizeNim(form.nim);
  const matchedEmployeeByNim = findEmployeeByNormalizedNim(presensiData, normalizedInputNim);
  const isPinLoginMode =
    normalizedInputNim && forcedNoPinNim === normalizedInputNim
      ? false
      : normalizedInputNim && forcedPinRequiredNim === normalizedInputNim
        ? true
        : Boolean(matchedEmployeeByNim?.hasPin);

  function resetPinUiState() {
    setPin('');
    setNewPin('');
    setConfirmNewPin('');
    setWantSetupPin(false);
    setForcedPinRequiredNim(null);
    setForcedNoPinNim(null);
    setShowPin(false);
    setShowNewPin(false);
  }

  function handleFormChange(field: keyof typeof form) {
    return (e: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = e.target.value;
      setForm((prev) => ({ ...prev, [field]: nextVal }));
      if (field === 'nim') {
        const nextNorm = normalizeNim(nextVal);
        if (nextNorm !== normalizedInputNim) {
          setPin('');
          setNewPin('');
          setConfirmNewPin('');
          setWantSetupPin(false);
        }
      }
      if (error) setError(null);
    };
  }

  // Handle Submit Absen Karyawan
  async function handleConfirmPresensi() {
    if (!selectedPerson || !selectedPerson.employeeId) return;

    setSubmittingPresensi(true);
    setPresensiError(null);
    setPresensiSuccessMsg(null);

    try {
      const res = await fetch('/api/kasir/presensi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action:     'CLOCK_IN',
          employeeId: selectedPerson.employeeId,
          scheduleId: selectedPerson.scheduleId,
          roleTask:   selectedRole,
        }),
      });

      const json = (await res.json()) as {
        success: boolean;
        data?: { message?: string };
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        setPresensiError(json.error ?? 'Gagal mencatat presensi.');
        return;
      }

      setPresensiSuccessMsg(
        json.data?.message ?? json.message ?? `Presensi berhasil! Selamat bertugas sebagai ${selectedRole}.`,
      );
      
      // Khusus Petugas Gudang: Langsung arahkan ke Portal Keamanan Gudang (NIM + PIN)
      if (selectedRole === 'Gudang') {
        const nimParam = selectedPerson.nim ? `?nim=${encodeURIComponent(selectedPerson.nim)}` : '';
        router.push(`/gudang/login${nimParam}`);
        return;
      }

      // Khusus Admin Shift: Langsung arahkan ke Portal Pengelola Tab Admin Kasir (NIM + PIN)
      if (selectedRole === 'Admin Shift') {
        const nimParam = selectedPerson.nim ? `?nim=${encodeURIComponent(selectedPerson.nim)}` : '';
        router.push(`/login${nimParam}`);
        return;
      }

      // Auto-fill & pindah ke tab Login POS jika orang ini bertugas sebagai Kasir
      if (selectedRole === 'Kasir') {
        setForm({
          fullName:     selectedPerson.fullName ?? '',
          nim:          selectedPerson.nim ?? '',
          programStudi: selectedPerson.programStudi ?? '',
        });
        resetPinUiState();
        setError(null);
        setActiveTab('pos');
      }

      setSelectedPerson(null);
      setSelectedShiftGroup(null);
      await loadPresensi(); // Refresh daftar agar badge langsung hijau
    } catch {
      setPresensiError('Gagal menghubungi server.');
    } finally {
      setSubmittingPresensi(false);
    }
  }

  // Handle Absen Pengganti (Badal)
  async function handleConfirmBadal(e: React.FormEvent) {
    e.preventDefault();
    if (!badalEmployeeId || !badalScheduleId) {
      setPresensiError('Pilih nama mahasiswa dan sesi shift.');
      return;
    }

    setSubmittingPresensi(true);
    setPresensiError(null);
    setPresensiSuccessMsg(null);
    try {
      const res = await fetch('/api/kasir/presensi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CLOCK_IN',
          employeeId: badalEmployeeId,
          scheduleId: badalScheduleId,
          roleTask: badalRole,
          isSubstitute: true,
          notes: badalNote.trim() || 'Pengganti shift',
        }),
      });
      const json = (await res.json()) as { success: boolean; data?: { message?: string }; message?: string; error?: string };
      if (!res.ok || !json.success) {
        setPresensiError(json.error ?? 'Gagal mencatat absen pengganti.');
        return;
      }

      const chosenEmp = presensiData?.allEmployees?.find((x) => x.id === badalEmployeeId);
      setPresensiSuccessMsg(json.data?.message ?? json.message ?? 'Absen pengganti berhasil dicatat.');
      setShowBadalModal(false);
      setBadalEmployeeId('');
      setBadalNote('');
      setBadalSearch('');

      if (badalRole === 'Kasir' && chosenEmp) {
        setForm({ fullName: chosenEmp.fullName, nim: chosenEmp.nim, programStudi: chosenEmp.programStudi });
        resetPinUiState();
        setActiveTab('pos');
      }
      await loadPresensi();
    } catch {
      setPresensiError('Gagal menghubungi server.');
    } finally {
      setSubmittingPresensi(false);
    }
  }

  // Handle Presensi Pulang (Clock-Out)
  async function handleClockOut(p: ShiftPersonnel) {
    if (!p.employeeId) return;
    const rowKey = `${p.scheduleId}_${p.employeeId}`;
    if (clockingOutKey === rowKey) return;
    const confirmOut = window.confirm(`Konfirmasi presensi pulang untuk ${p.fullName}?`);
    if (!confirmOut) return;

    setClockingOutKey(rowKey);
    setPresensiError(null);
    setPresensiSuccessMsg(null);
    try {
      const res = await fetch('/api/kasir/presensi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action:     'CLOCK_OUT',
          employeeId: p.employeeId,
          scheduleId: p.scheduleId,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: { message?: string };
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        setPresensiError(json.error ?? 'Gagal mencatat presensi pulang.');
        return;
      }
      setPresensiSuccessMsg(
        json.data?.message ?? json.message ?? `Presensi pulang berhasil dicatat untuk ${p.fullName}.`,
      );
      await loadPresensi();
    } catch {
      setPresensiError('Gagal menghubungi server.');
    } finally {
      setClockingOutKey(null);
    }
  }

  // Handle Ajukan Izin / Sakit Mandiri (PIN atau buat PIN perdana sekaligus)
  async function handleSubmitSelfIzin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!izinPerson || !izinPerson.employeeId || submittingIzin) return;

    const cleanNotes = izinNotes.trim();
    if (cleanNotes.length < 3) {
      setIzinError('Isi alasan izin minimal 3 karakter.');
      return;
    }

    const isSetupMode = !izinPerson.hasPin;
    let payload: Record<string, unknown>;

    if (isSetupMode) {
      const cleanNim = izinVerifyNim.trim();
      const cleanName = izinVerifyName.trim();
      const cleanProdi = izinVerifyProdi.trim();
      const cleanNewPin = izinNewPin.trim();
      const cleanConfirm = izinConfirmNewPin.trim();

      if (!cleanNim || !cleanName || !cleanProdi) {
        setIzinError('Lengkapi NIM, Nama Lengkap, dan Program Studi untuk verifikasi identitas.');
        return;
      }
      if (!PIN_DIGIT_REGEX.test(cleanNewPin)) {
        setIzinError('PIN baru harus terdiri dari 6 sampai 8 angka.');
        return;
      }
      if (cleanNewPin !== cleanConfirm) {
        setIzinError('Konfirmasi PIN baru tidak cocok. Pastikan kedua kolom sama.');
        return;
      }

      payload = {
        employeeId: izinPerson.employeeId,
        scheduleId: izinPerson.scheduleId,
        setupPin: true,
        nim: cleanNim,
        fullName: cleanName,
        programStudi: cleanProdi,
        newPin: cleanNewPin,
        confirmNewPin: cleanConfirm,
        category: izinCategory,
        notes: cleanNotes,
      };
    } else {
      const cleanPin = izinPin.trim();
      if (!PIN_DIGIT_REGEX.test(cleanPin)) {
        setIzinError('Masukkan PIN keamanan yang terdiri dari 6 sampai 8 angka.');
        return;
      }

      payload = {
        employeeId: izinPerson.employeeId,
        scheduleId: izinPerson.scheduleId,
        pin: cleanPin,
        category: izinCategory,
        notes: cleanNotes,
      };
    }

    setSubmittingIzin(true);
    setIzinError(null);
    setPresensiError(null);
    setPresensiSuccessMsg(null);

    try {
      const res = await fetch('/api/kasir/presensi/izin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        code?: string;
        data?: { message?: string };
      };
      if (!res.ok || !json.success) {
        if (json.code === 'PIN_ALREADY_SET') {
          setIzinPerson((prev) => (prev ? { ...prev, hasPin: true } : prev));
          setIzinNewPin('');
          setIzinConfirmNewPin('');
          void loadPresensi();
        } else if (json.code === 'PIN_NOT_SET') {
          setIzinPerson((prev) => (prev ? { ...prev, hasPin: false } : prev));
          setIzinPin('');
          void loadPresensi();
        }
        setIzinError(json.error ?? 'Gagal mencatat pengajuan izin.');
        return;
      }

      const personName = izinPerson.fullName ?? 'Mahasiswa';
      closeIzinModal();
      setPresensiSuccessMsg(
        json.data?.message ?? `Pengajuan izin untuk ${personName} berhasil dicatat.`,
      );
      await loadPresensi();
    } catch {
      setIzinError('Gagal menghubungi server. Periksa koneksi jaringan.');
    } finally {
      setSubmittingIzin(false);
    }
  }

  // Handle Login Kasir ke POS (Opsi B1: PIN jika sudah punya, atau Transisi Lunak)
  async function handlePosLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmedNim = form.nim.trim();
    const normalizedNim = normalizeNim(trimmedNim);

    if (!trimmedNim) {
      setError('NIM wajib diisi terlebih dahulu.');
      return;
    }

    let requestBody: Record<string, string>;

    if (isPinLoginMode) {
      const cleanPin = pin.trim();
      if (!PIN_DIGIT_REGEX.test(cleanPin)) {
        setError('Masukkan PIN keamanan yang terdiri dari 6 sampai 8 angka.');
        return;
      }
      requestBody = {
        nim: trimmedNim,
        pin: cleanPin,
      };
    } else {
      const trimmedName = form.fullName.trim();
      const trimmedProdi = form.programStudi.trim();
      if (!trimmedName || !trimmedProdi) {
        setError('Semua kolom wajib diisi: NIM, Nama Lengkap, dan Program Studi.');
        return;
      }

      requestBody = {
        fullName: trimmedName,
        nim: trimmedNim,
        programStudi: trimmedProdi,
      };

      if (wantSetupPin) {
        const cleanNewPin = newPin.trim();
        const cleanConfirm = confirmNewPin.trim();
        if (!PIN_DIGIT_REGEX.test(cleanNewPin)) {
          setError('PIN baru harus terdiri dari 6 sampai 8 angka.');
          return;
        }
        if (cleanNewPin !== cleanConfirm) {
          setError('Konfirmasi PIN baru tidak cocok. Pastikan kedua kolom sama.');
          return;
        }
        requestBody.newPin = cleanNewPin;
        requestBody.confirmNewPin = cleanConfirm;
      }
    }

    setIsLoading(true);

    try {
      const res = await fetch('/api/auth/kasir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      const json = await res.json() as {
        success: boolean;
        data?: { redirect?: string; name?: string; shiftId?: string; hasPin?: boolean };
        error?: string;
        code?: string;
      };

      if (!res.ok || !json.success || !json.data) {
        if (json.code === 'PIN_REQUIRED' && normalizedNim) {
          setForcedNoPinNim(null);
          setForcedPinRequiredNim(normalizedNim);
          setWantSetupPin(false);
        } else if (json.code === 'PIN_NOT_SET' && normalizedNim) {
          setForcedPinRequiredNim(null);
          setForcedNoPinNim(normalizedNim);
          setPin('');
        }

        setError(
          json.error ??
            (isPinLoginMode
              ? 'NIM atau PIN tidak sesuai. Periksa kembali atau hubungi Pengelola jika lupa PIN.'
              : 'Data tidak ditemukan. Periksa kembali Nama, NIM, dan Program Studi Anda.'),
        );
        return;
      }

      try {
        window.localStorage.removeItem('pos_auto_logout_emp_id');
      } catch {
        // Abaikan error localStorage di private mode
      }
      router.push(json.data.redirect ?? '/kasir/pos');
      router.refresh();
    } catch {
      setError('Koneksi gagal. Periksa jaringan internet Anda.');
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div className="auth-wrapper">
      <main
        className="auth-card"
        role="main"
        style={{
          maxWidth: activeTab === 'presensi' ? 520 : 420,
          transition: 'max-width 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        {/* Header Logo */}
        <div className="auth-logo" style={{ marginBottom: 'var(--space-4)' }}>
          <div style={{ width: 64, height: 64, position: 'relative' }}>
            <Image
              src="/logo.png"
              alt="Logo Wiramart UNPERBA"
              fill
              sizes="64px"
              style={{ objectFit: 'contain' }}
              priority
            />
          </div>
          <div>
            <div className="auth-logo-name">WIRAMART UNPERBA</div>
            <div className="auth-logo-sub">Unit Kegiatan Mahasiswa Kewirausahaan</div>
          </div>
        </div>

        {/* Tab Navigation Switcher */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 4,
            padding: 4,
            backgroundColor: 'var(--color-surface-muted, #f1f5f9)',
            borderRadius: 'var(--radius-lg)',
            marginBottom: 'var(--space-5)',
          }}
        >
          <button
            type="button"
            onClick={() => { setActiveTab('presensi'); setError(null); }}
            style={{
              minHeight: 44,
              padding: '8px 12px',
              borderRadius: 'var(--radius-md)',
              border: 'none',
              cursor: 'pointer',
              fontWeight: activeTab === 'presensi' ? 'var(--weight-bold)' : 'var(--weight-medium)',
              fontSize: 'var(--text-xs)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              backgroundColor: activeTab === 'presensi' ? 'white' : 'transparent',
              color: activeTab === 'presensi' ? 'var(--color-primary)' : 'var(--color-text-muted)',
              boxShadow: activeTab === 'presensi' ? 'var(--shadow-sm)' : 'none',
              transition: 'all 0.15s ease',
            }}
          >
            <UserCheck size={15} />
            <span>1. Presensi Shift</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('pos'); setPresensiError(null); setPresensiSuccessMsg(null); }}
            style={{
              minHeight: 44,
              padding: '8px 12px',
              borderRadius: 'var(--radius-md)',
              border: 'none',
              cursor: 'pointer',
              fontWeight: activeTab === 'pos' ? 'var(--weight-bold)' : 'var(--weight-medium)',
              fontSize: 'var(--text-xs)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              backgroundColor: activeTab === 'pos' ? 'white' : 'transparent',
              color: activeTab === 'pos' ? 'var(--color-primary)' : 'var(--color-text-muted)',
              boxShadow: activeTab === 'pos' ? 'var(--shadow-sm)' : 'none',
              transition: 'all 0.15s ease',
            }}
          >
            <LogIn size={15} />
            <span>2. Login Kasir (POS)</span>
          </button>
        </div>

        {/* ─── TAB 1: KIOSK PRESENSI SHIFT (SEMUA ORANG) ─── */}
        {activeTab === 'presensi' && (
          <div>
            <div style={{ marginBottom: 'var(--space-3)' }}>
              <h1 className="auth-title" style={{ fontSize: 'var(--text-lg)', marginBottom: 2 }}>
                Absen Shift
              </h1>
              <p className="auth-subtitle" style={{ fontSize: 'var(--text-xs)', margin: 0 }}>
                Pilih nama Anda atau gunakan Absen Pengganti.
              </p>
            </div>

            {/* Info Waktu & Toleransi */}
            {presensiData && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '6px 12px',
                  padding: '8px 12px',
                  backgroundColor: 'var(--color-primary-light)',
                  borderRadius: 'var(--radius-md)',
                  marginBottom: 'var(--space-4)',
                  fontSize: 'var(--text-xs)',
                  color: 'var(--color-primary)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 'var(--weight-semibold)' }}>
                  <Calendar size={14} style={{ flexShrink: 0 }} />
                  <span>{presensiData.hari}, {presensiData.tanggal}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Clock size={13} style={{ flexShrink: 0 }} />
                    <span>Pukul <strong>{presensiData.jamSekarang} WIB</strong></span>
                  </span>
                  <span style={{ opacity: 0.75 }}>·</span>
                  <span>Toleransi <strong>+{presensiData.toleransiMenit} mnt</strong></span>
                </div>
              </div>
            )}

            {/* Success Alert */}
            {presensiSuccessMsg && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 'var(--space-2)',
                  padding: '10px 12px',
                  backgroundColor: 'var(--color-success-light, #dcfce7)',
                  border: '1px solid var(--color-success)',
                  borderRadius: 'var(--radius-md)',
                  marginBottom: 'var(--space-4)',
                  color: 'var(--color-success)',
                  fontSize: 'var(--text-xs)',
                  fontWeight: 'var(--weight-semibold)',
                }}
              >
                <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
                <span>{presensiSuccessMsg}</span>
              </div>
            )}

            {/* Error Alert */}
            {presensiError && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 'var(--space-2)',
                  padding: '10px 12px',
                  backgroundColor: 'var(--color-error-light)',
                  border: '1px solid var(--color-error)',
                  borderRadius: 'var(--radius-md)',
                  marginBottom: 'var(--space-4)',
                  color: 'var(--color-error)',
                  fontSize: 'var(--text-xs)',
                  fontWeight: 'var(--weight-medium)',
                }}
              >
                <AlertCircle size={16} style={{ flexShrink: 0 }} />
                <span>{presensiError}</span>
              </div>
            )}

            {/* Loading & Status Operasional Berdasarkan Hari & Jam WIB */}
            {loadingPresensi ? (
              <div style={{ textAlign: 'center', padding: 'var(--space-6)', color: 'var(--color-text-muted)' }}>
                <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto var(--space-2)' }} />
                <p style={{ fontSize: 'var(--text-xs)' }}>Memuat jadwal shift hari ini...</p>
              </div>
            ) : (() => {
              const hariUpper = (presensiData?.hari ?? '').toUpperCase();
              const isWeekday = ['SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT'].includes(hariUpper);
              
              const [h, m] = (presensiData?.jamSekarang ?? '00:00').split(':').map(Number);
              const totalMenit = (h ?? 0) * 60 + (m ?? 0);

              let isWeekendActive = false;
              let isWeekendClosed = false;
              let isWeekdayClosed = false;

              if (isWeekday) {
                // Hari kerja aktif 05:00 s/d 22:00 WIB
                if (totalMenit < 5 * 60 || totalMenit > 22 * 60) {
                  isWeekdayClosed = true;
                }
              } else {
                // Akhir Pekan (Sabtu & Minggu):
                if (hariUpper === 'SABTU') {
                  // Sabtu buka 06:00 (360) s/d 21:00 (1260)
                  if (totalMenit >= 6 * 60 && totalMenit <= 21 * 60) {
                    isWeekendActive = true;
                  } else {
                    isWeekendClosed = true;
                  }
                } else if (hariUpper === 'MINGGU') {
                  // Minggu buka 06:00 (360) s/d 22:00 (1320)
                  if (totalMenit >= 6 * 60 && totalMenit <= 22 * 60) {
                    isWeekendActive = true;
                  } else {
                    isWeekendClosed = true;
                  }
                } else {
                  isWeekendClosed = true;
                }
              }

              // ── Hari Kerja Sebelum Jam 05:00 Subuh atau Setelah Jam 22:00 Malam ──
              if (isWeekdayClosed) {
                return (
                  <div
                    style={{
                      textAlign: 'center',
                      padding: 'var(--space-5) var(--space-4)',
                      backgroundColor: 'var(--color-surface-muted, #f8fafc)',
                      border: '1px dashed var(--color-border)',
                      borderRadius: 'var(--radius-lg)',
                    }}
                  >
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '4px 10px',
                        backgroundColor: 'rgba(59, 130, 246, 0.1)',
                        color: 'var(--color-primary)',
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 'bold',
                        marginBottom: 10,
                      }}
                    >
                      <Clock size={13} />
                      <span>Di Luar Jam Operasional</span>
                    </div>
                    <h2 style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-bold)', margin: '0 0 6px', color: 'var(--color-text)' }}>
                      Toko Tutup ({presensiData?.jamSekarang} WIB)
                    </h2>
                    <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: '0 0 var(--space-4)', lineHeight: 1.5 }}>
                      Presensi shift {presensiData?.hari} aktif mulai <strong>05:00 WIB</strong>.
                    </p>
                    <div style={{ maxWidth: 300, width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => setActiveTab('pos')}
                        className="btn btn-primary"
                        style={{ width: '100%', maxWidth: '100%', whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.3, fontSize: 'var(--text-xs)', padding: '10px 12px' }}
                      >
                        Login Kasir (POS)
                      </button>
                      <button
                        type="button"
                        onClick={() => router.push('/login')}
                        className="btn btn-secondary"
                        style={{ width: '100%', maxWidth: '100%', whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.3, fontSize: 'var(--text-xs)', padding: '10px 12px' }}
                      >
                        Login Pengelola
                      </button>
                    </div>
                  </div>
                );
              }

              // ── Jendela Weekend Aktif (Sabtu 06-21 / Minggu 06-22): Opname & Restock ──
              if (isWeekendActive) {
                return (
                  <div
                    style={{
                      textAlign: 'center',
                      padding: 'var(--space-5) var(--space-4)',
                      backgroundColor: 'var(--color-surface-muted, #f8fafc)',
                      border: '1px dashed var(--color-border)',
                      borderRadius: 'var(--radius-lg)',
                    }}
                  >
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '4px 10px',
                        backgroundColor: 'rgba(59, 130, 246, 0.1)',
                        color: 'var(--color-primary)',
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 'bold',
                        marginBottom: 10,
                      }}
                    >
                      <Package size={13} style={{ flexShrink: 0 }} />
                      <span>Operasional Akhir Pekan</span>
                    </div>
                    <h2 style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-bold)', margin: '0 0 6px', color: 'var(--color-text)' }}>
                      Gudang, Opname &amp; Restock ({presensiData?.hari})
                    </h2>
                    <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: '0 0 var(--space-4)', lineHeight: 1.5 }}>
                      Shift reguler libur. Akses opname, restock, dan FEFO aktif s.d. pukul {hariUpper === 'SABTU' ? '21:00' : '22:00'} WIB.
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 300, width: '100%', margin: '0 auto' }}>
                      <button
                        type="button"
                        onClick={() => router.push('/gudang/login')}
                        className="btn btn-primary"
                        style={{
                          width: '100%',
                          maxWidth: '100%',
                          whiteSpace: 'normal',
                          textAlign: 'center',
                          lineHeight: 1.3,
                          fontSize: 'var(--text-xs)',
                          padding: '10px 12px',
                        }}
                      >
                        <Package size={14} style={{ flexShrink: 0 }} />
                        <span>Portal Gudang &amp; FEFO (PIN)</span>
                        <ChevronRight size={14} style={{ flexShrink: 0 }} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('pos')}
                        className="btn btn-secondary"
                        style={{
                          width: '100%',
                          maxWidth: '100%',
                          whiteSpace: 'normal',
                          textAlign: 'center',
                          lineHeight: 1.3,
                          fontSize: 'var(--text-xs)',
                          padding: '10px 12px',
                        }}
                      >
                        Login Kasir POS Khusus
                      </button>
                    </div>
                  </div>
                );
              }

              // ── Jendela Weekend Tutup (Malam Hari: Sabtu >21:00 / Minggu >22:00) ──
              if (isWeekendClosed) {
                return (
                  <div
                    style={{
                      textAlign: 'center',
                      padding: 'var(--space-5) var(--space-4)',
                      backgroundColor: 'var(--color-surface-muted, #f8fafc)',
                      border: '1px dashed var(--color-border)',
                      borderRadius: 'var(--radius-lg)',
                    }}
                  >
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '4px 10px',
                        backgroundColor: 'rgba(239, 68, 68, 0.1)',
                        color: '#ef4444',
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 'bold',
                        marginBottom: 10,
                      }}
                    >
                      <Clock size={13} />
                      <span>Akhir Pekan Ditutup</span>
                    </div>
                    <h2 style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-bold)', margin: '0 0 6px', color: 'var(--color-text)' }}>
                      Toko &amp; Gudang Tutup ({presensiData?.jamSekarang} WIB)
                    </h2>
                    <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: '0 0 var(--space-4)', lineHeight: 1.5 }}>
                      {hariUpper === 'MINGGU'
                        ? 'Presensi shift reguler aktif kembali besok Senin pukul 05:00 WIB.'
                        : 'Operasional akhir pekan buka kembali besok Minggu pukul 06:00 WIB.'}
                    </p>
                    <div style={{ maxWidth: 300, width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => setActiveTab('pos')}
                        className="btn btn-primary"
                        style={{ width: '100%', maxWidth: '100%', whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.3, fontSize: 'var(--text-xs)', padding: '10px 12px' }}
                      >
                        Login Petugas (POS)
                      </button>
                      <button
                        type="button"
                        onClick={() => router.push('/gudang/login')}
                        className="btn btn-secondary"
                        style={{ width: '100%', maxWidth: '100%', whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.3, fontSize: 'var(--text-xs)', padding: '10px 12px' }}
                      >
                        Portal Gudang &amp; FEFO
                      </button>
                    </div>
                  </div>
                );
              }

              // ── Hari Kerja tetapi tidak ada shift (misal hari libur nasional) ──
              if (!presensiData || presensiData.shifts.length === 0) {
                return (
                  <div
                    style={{
                      textAlign: 'center',
                      padding: 'var(--space-6) var(--space-4)',
                      backgroundColor: 'var(--color-surface-muted, #f8fafc)',
                      border: '1px dashed var(--color-border)',
                      borderRadius: 'var(--radius-lg)',
                    }}
                  >
                    <Calendar size={28} style={{ color: 'var(--color-text-muted)', margin: '0 auto 8px' }} />
                    <h2 style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-bold)', margin: '0 0 4px', color: 'var(--color-text)' }}>
                      Tidak Ada Jadwal Shift Hari Ini
                    </h2>
                    <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: '0 0 var(--space-4)' }}>
                      Tidak ditemukan jadwal shift reguler untuk hari {presensiData?.hari}.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('pos')}
                      className="btn btn-secondary"
                      style={{ fontSize: 'var(--text-xs)', padding: '6px 12px' }}
                    >
                      Buka Login Petugas
                    </button>
                  </div>
                );
              }

              // ── SENIN - JUMAT (PRODUCTION NORMAL: 43 SLOT REGULER) ──
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
                  {presensiData.shifts.map((s, idx) => (
                    <div
                      key={idx}
                      style={{
                        border: s.isCurrent ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-lg)',
                        padding: 'var(--space-3)',
                        backgroundColor: s.isCurrent ? 'var(--color-surface, white)' : 'var(--color-surface-muted, #fafafa)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontWeight: 'var(--weight-bold)', fontSize: 'var(--text-sm)', color: 'var(--color-text)' }}>
                            Shift {idx === 0 ? 'Pagi' : 'Siang'}: {s.label}
                          </span>
                          {s.isCurrent && (
                            <span style={{ backgroundColor: 'var(--color-primary)', color: 'white', fontSize: 10, padding: '2px 6px', borderRadius: 10, fontWeight: 'bold' }}>
                              AKTIF
                            </span>
                          )}
                          {s.personnel.length < 4 && (
                            <span style={{ backgroundColor: 'var(--color-surface-alt, #f1f5f9)', color: 'var(--color-text-muted)', fontSize: 10, padding: '2px 6px', borderRadius: 10, border: '1px solid var(--color-border)' }}>
                              {s.personnel.length} Personel (Fleksibel)
                            </span>
                          )}
                        </div>
                        <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                          {s.personnel.filter(p => p.attendance.isAttended).length} / {s.personnel.length} Hadir
                        </span>
                      </div>

                      {s.personnel.length < 4 && (
                        <div style={{
                          padding: '6px 10px',
                          backgroundColor: 'rgba(59, 130, 246, 0.06)',
                          border: '1px solid rgba(59, 130, 246, 0.2)',
                          borderRadius: 'var(--radius-md)',
                          fontSize: 11,
                          color: 'var(--color-primary)',
                          marginBottom: 10,
                        }}>
                          Shift fleksibel ({s.personnel.length} orang).
                        </div>
                      )}

                      {/* Personnel List */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {s.personnel.map((p) => {
                          const isAttended = p.attendance.isAttended;
                          const isAbsentMarked =
                            !isAttended &&
                            (p.attendance.status === 'IJIN' || p.attendance.status === 'TIDAK_HADIR');
                          const rowKey = `${p.scheduleId}_${p.employeeId ?? p.orderInSlot}`;
                          const isClockingOut = clockingOutKey === `${p.scheduleId}_${p.employeeId ?? ''}`;
                          return (
                            <div
                              key={rowKey}
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                                padding: '8px 10px',
                                borderRadius: 'var(--radius-md)',
                                backgroundColor: isAttended
                                  ? 'rgba(34, 197, 94, 0.08)'
                                  : isAbsentMarked
                                    ? 'rgba(245, 158, 11, 0.07)'
                                    : 'white',
                                border: isAttended
                                  ? '1px solid rgba(34, 197, 94, 0.35)'
                                  : isAbsentMarked
                                    ? '1px solid rgba(245, 158, 11, 0.35)'
                                    : '1px solid var(--color-border)',
                              }}
                            >
                              <div style={{ minWidth: 0, flex: '1 1 160px' }}>
                                <div style={{ fontWeight: 'var(--weight-semibold)', fontSize: 'var(--text-sm)', color: 'var(--color-text)' }}>
                                  {p.fullName}
                                </div>
                                <div style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'flex', flexWrap: 'wrap', gap: '2px 8px' }}>
                                  <span>NIM: {p.nim}</span>
                                  {p.attendance.notes && (
                                    <span style={{ color: 'var(--color-primary)', fontWeight: 500, overflowWrap: 'anywhere' }}>
                                      {p.attendance.notes}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Status / Action Button */}
                              {isAttended ? (
                                <div style={{ textAlign: 'right' }}>
                                  {p.attendance.isClockedOut ? (
                                    <span
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 4,
                                        fontSize: 11,
                                        fontWeight: 'bold',
                                        color: 'var(--color-primary)',
                                        backgroundColor: 'var(--color-primary-light)',
                                        padding: '3px 8px',
                                        borderRadius: 999,
                                      }}
                                    >
                                      Selesai ({p.attendance.clockInTime ?? '—'} – {p.attendance.clockOutTime ?? '—'})
                                    </span>
                                  ) : (
                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                      <span
                                        style={{
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: 4,
                                          fontSize: 11,
                                          fontWeight: 'bold',
                                          color: p.attendance.status === 'TELAT' ? '#d97706' : '#15803d',
                                          backgroundColor: p.attendance.status === 'TELAT' ? '#fef3c7' : '#dcfce7',
                                          padding: '3px 8px',
                                          borderRadius: 999,
                                        }}
                                      >
                                        <CheckCircle2 size={12} />
                                        {p.attendance.status === 'TELAT'
                                          ? `Telat (${p.attendance.clockInTime ?? '—'})`
                                          : `Hadir (${p.attendance.clockInTime ?? '—'})`}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => handleClockOut(p)}
                                        disabled={isClockingOut}
                                        className="btn btn-secondary"
                                        style={{
                                          padding: '2px 8px',
                                          fontSize: 10,
                                          fontWeight: 'var(--weight-bold)',
                                          borderRadius: 'var(--radius-sm)',
                                        }}
                                        title="Presensi Pulang (Clock-Out)"
                                      >
                                        {isClockingOut ? '...' : 'Pulang'}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              ) : isAbsentMarked ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    fontSize: 11,
                                    fontWeight: 'bold',
                                    color: p.attendance.status === 'TIDAK_HADIR' ? '#b91c1c' : '#1d4ed8',
                                    backgroundColor: p.attendance.status === 'TIDAK_HADIR' ? '#fee2e2' : '#dbeafe',
                                    padding: '3px 8px',
                                    borderRadius: 999,
                                  }}
                                >
                                  {p.attendance.status === 'TIDAK_HADIR' ? 'Tidak Hadir' : 'Izin'}
                                </span>
                              ) : (
                                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 6 }}>
                                  {totalMenit < 23 * 60 + 30 && Boolean(p.employeeId) && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setIzinPerson(p);
                                        setIzinCategory('SAKIT');
                                        setIzinPin('');
                                        setShowIzinPin(false);
                                        setIzinVerifyNim('');
                                        setIzinVerifyName('');
                                        setIzinVerifyProdi('');
                                        setIzinNewPin('');
                                        setIzinConfirmNewPin('');
                                        setShowIzinNewPin(false);
                                        setIzinNotes('');
                                        setIzinError(null);
                                        setPresensiError(null);
                                      }}
                                      className="btn btn-secondary"
                                      style={{
                                        padding: '5px 10px',
                                        fontSize: 'var(--text-xs)',
                                        borderRadius: 'var(--radius-md)',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      Izin / Sakit
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedPerson(p);
                                      setSelectedShiftGroup(s);

                                      // Deteksi kuota terisi di shift ini
                                      let isKasirTaken = false;
                                      let isAdminTaken = false;
                                      for (const other of s.personnel) {
                                        if (other.attendance.isAttended && other.employeeId !== p.employeeId) {
                                          const rt = other.attendance.roleTask ?? '';
                                          const n = other.attendance.notes ?? '';
                                          if (rt === 'Kasir' || n.includes('Peran: Kasir')) isKasirTaken = true;
                                          if (
                                            rt === 'Admin Shift' ||
                                            rt === 'Ketua Admin' ||
                                            n.includes('Peran: Admin Shift') ||
                                            n.includes('Peran: Ketua Admin')
                                          ) {
                                            isAdminTaken = true;
                                          }
                                        }
                                      }

                                      let initialRole: RoleOption = 'CS Pelayan';
                                      const jab = (p.defaultJabatan ?? '').toLowerCase();

                                      if (p.orderInSlot === 1 || jab.includes('admin') || jab.includes('ketua')) {
                                        initialRole = isAdminTaken ? 'CS Pelayan' : 'Admin Shift';
                                      } else if (p.orderInSlot === 3 || jab.includes('gudang')) {
                                        initialRole = 'Gudang';
                                      } else if (p.orderInSlot === 4 || jab.includes('pelayan') || jab.includes('service') || jab.includes('cs')) {
                                        initialRole = 'CS Pelayan';
                                      } else if (p.orderInSlot >= 5) {
                                        // Personel ke-5 ke atas (misal shift siang 5 orang):
                                        // Prioritaskan CS Pelayan / Gudang (bebas multi-orang)
                                        initialRole = jab.includes('gudang') ? 'Gudang' : 'CS Pelayan';
                                      } else {
                                        initialRole = isKasirTaken ? 'CS Pelayan' : 'Kasir';
                                      }

                                      setSelectedRole(initialRole);
                                      setPresensiError(null);
                                    }}
                                    className="btn btn-primary"
                                    style={{
                                      padding: '5px 12px',
                                      fontSize: 'var(--text-xs)',
                                      borderRadius: 'var(--radius-md)',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    Absen Masuk
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}

            {/* Bottom Shortcut to POS (hanya tampil saat jadwal shift reguler aktif) */}
            {(() => {
              const hariUpper = (presensiData?.hari ?? '').toUpperCase();
              const isWeekday = ['SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU', 'MINGGU'].includes(hariUpper);
              const [h, m] = (presensiData?.jamSekarang ?? '00:00').split(':').map(Number);
              const totalMenit = (h ?? 0) * 60 + (m ?? 0);
              const isOpenWeekday = isWeekday && totalMenit >= 0 && totalMenit <= 24 * 60;
              if (loadingPresensi || !isOpenWeekday || !presensiData?.shifts.length) return null;

              return (
                <div style={{ marginTop: 'var(--space-5)', textAlign: 'center', borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-4)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => {
                      const activeGroup = presensiData.shifts.find((sh) => sh.isCurrent) ?? presensiData.shifts[0];
                      setBadalScheduleId(activeGroup?.defaultScheduleId ?? activeGroup?.personnel[0]?.scheduleId ?? '');
                      setBadalEmployeeId('');
                      let kTaken = false;
                      let aTaken = false;
                      for (const other of activeGroup?.personnel ?? []) {
                        if (!other.attendance.isAttended) continue;
                        const rt = other.attendance.roleTask ?? '';
                        const n = other.attendance.notes ?? '';
                        if (rt === 'Kasir' || n.includes('Peran: Kasir')) kTaken = true;
                        if (rt === 'Admin Shift' || rt === 'Ketua Admin' || n.includes('Peran: Admin Shift') || n.includes('Peran: Ketua Admin')) aTaken = true;
                      }
                      setBadalRole(!kTaken ? 'Kasir' : !aTaken ? 'Admin Shift' : 'Gudang');
                      setBadalNote('');
                      setBadalSearch('');
                      setPresensiError(null);
                      setShowBadalModal(true);
                    }}
                    className="btn btn-secondary"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      fontSize: 'var(--text-xs)',
                      minHeight: 44,
                      width: '100%',
                      fontWeight: 700,
                    }}
                  >
                    <UserCheck size={15} />
                    <span>Absen Pengganti / Tambahan Shift</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('pos')}
                    className="btn btn-primary btn-full"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      fontSize: 'var(--text-xs)',
                      minHeight: 44,
                      width: '100%',
                    }}
                  >
                    <span>Masuk Kasir (POS)</span>
                    <ChevronRight size={16} style={{ flexShrink: 0 }} />
                  </button>
                  <button
                    type="button"
                    onClick={() => router.push('/gudang/login')}
                    className="btn btn-secondary"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      fontSize: '11px',
                      minHeight: 44,
                      width: '100%',
                    }}
                  >
                    <Package size={13} style={{ flexShrink: 0 }} />
                    <span>Portal Gudang</span>
                    <ChevronRight size={13} style={{ flexShrink: 0 }} />
                  </button>
                </div>
              );
            })()}
          </div>
        )}

        {/* ─── MODAL ABSEN PENGGANTI / BADAL ─── */}
        {showBadalModal && presensiData && (() => {
          const badalShiftGroup = presensiData.shifts.find(
            (sh) => (sh.defaultScheduleId ?? sh.personnel[0]?.scheduleId ?? '') === badalScheduleId,
          );
          let badalKasirOccupant: string | null = null;
          let badalAdminOccupant: string | null = null;
          if (badalShiftGroup) {
            for (const other of badalShiftGroup.personnel) {
              if (!other.attendance.isAttended) continue;
              const rt = other.attendance.roleTask ?? '';
              const n = other.attendance.notes ?? '';
              if (rt === 'Kasir' || n.includes('Peran: Kasir')) {
                badalKasirOccupant = other.fullName ?? 'rekan lain';
              }
              if (
                rt === 'Admin Shift' ||
                rt === 'Ketua Admin' ||
                n.includes('Peran: Admin Shift') ||
                n.includes('Peran: Ketua Admin')
              ) {
                badalAdminOccupant = other.fullName ?? 'rekan lain';
              }
            }
          }
          const pickDefaultBadalRole = (schedId: string): RoleOption => {
            const grp = presensiData.shifts.find(
              (sh) => (sh.defaultScheduleId ?? sh.personnel[0]?.scheduleId ?? '') === schedId,
            );
            let kTaken = false;
            let aTaken = false;
            for (const other of grp?.personnel ?? []) {
              if (!other.attendance.isAttended) continue;
              const rt = other.attendance.roleTask ?? '';
              const n = other.attendance.notes ?? '';
              if (rt === 'Kasir' || n.includes('Peran: Kasir')) kTaken = true;
              if (rt === 'Admin Shift' || rt === 'Ketua Admin' || n.includes('Peran: Admin Shift') || n.includes('Peran: Ketua Admin')) aTaken = true;
            }
            if (!kTaken) return 'Kasir';
            if (!aTaken) return 'Admin Shift';
            return 'Gudang';
          };

          return (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget && !submittingPresensi) {
                setShowBadalModal(false);
                setPresensiError(null);
              }
            }}
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 9999,
              padding: 16,
              backdropFilter: 'blur(4px)',
            }}
          >
            <form
              onSubmit={handleConfirmBadal}
              className="card"
              style={{
                maxWidth: 400,
                width: '100%',
                maxHeight: '90dvh',
                overflowY: 'auto',
                backgroundColor: 'white',
                borderRadius: 16,
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <h2 style={{ fontSize: '1rem', fontWeight: 800, margin: 0 }}>Absen Pengganti</h2>

              {presensiError && (
                <div
                  role="alert"
                  style={{
                    backgroundColor: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    color: '#dc2626',
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-md)',
                    fontSize: 'var(--text-xs)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <AlertCircle size={14} style={{ flexShrink: 0 }} />
                  <span>{presensiError}</span>
                </div>
              )}

              <div>
                <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>Sesi Shift</label>
                <select
                  className="form-input"
                  value={badalScheduleId}
                  onChange={(e) => {
                    const nextSchedId = e.target.value;
                    setBadalScheduleId(nextSchedId);
                    setBadalRole(pickDefaultBadalRole(nextSchedId));
                    setPresensiError(null);
                  }}
                  required
                  style={{ width: '100%', minHeight: 42 }}
                >
                  {presensiData.shifts.map((sh, i) => (
                    <option key={i} value={sh.defaultScheduleId ?? sh.personnel[0]?.scheduleId ?? ''}>
                      Shift {i === 0 ? 'Pagi' : 'Siang'} ({sh.label})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>Nama Mahasiswa</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Cari nama atau NIM..."
                  value={badalSearch}
                  onChange={(e) => setBadalSearch(e.target.value)}
                  style={{ minHeight: 38, marginBottom: 6, fontSize: 13 }}
                />
                <select
                  className="form-input"
                  value={badalEmployeeId}
                  onChange={(e) => {
                    setBadalEmployeeId(e.target.value);
                    setPresensiError(null);
                  }}
                  required
                  style={{ width: '100%', minHeight: 42 }}
                >
                  <option value="">-- Pilih Mahasiswa --</option>
                  {(presensiData.allEmployees ?? [])
                    .filter((emp) => {
                      const q = badalSearch.trim().toLowerCase();
                      return !q || emp.fullName.toLowerCase().includes(q) || emp.nim.includes(q);
                    })
                    .map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.fullName} ({emp.nim})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>Tugas</label>
                <select
                  className="form-input"
                  value={badalRole}
                  onChange={(e) => {
                    setBadalRole(e.target.value as RoleOption);
                    setPresensiError(null);
                  }}
                  style={{ width: '100%', minHeight: 42 }}
                >
                  <option value="Kasir" disabled={Boolean(badalKasirOccupant)}>
                    {badalKasirOccupant ? `Kasir (Sudah terisi: ${badalKasirOccupant})` : 'Kasir (Maks. 1 orang)'}
                  </option>
                  <option value="Admin Shift" disabled={Boolean(badalAdminOccupant)}>
                    {badalAdminOccupant ? `Admin Shift (Sudah terisi: ${badalAdminOccupant})` : 'Admin Shift (Maks. 1 orang)'}
                  </option>
                  <option value="Gudang">Gudang (Bisa &gt; 1 orang)</option>
                  <option value="CS Pelayan">CS Pelayan (Bisa &gt; 1 orang)</option>
                </select>
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>Keterangan</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Contoh: Menggantikan tgl 15"
                  value={badalNote}
                  onChange={(e) => setBadalNote(e.target.value)}
                  style={{ minHeight: 40, fontSize: 13 }}
                />
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => {
                    setShowBadalModal(false);
                    setPresensiError(null);
                  }}
                  className="btn btn-secondary"
                  style={{ flex: 1, minHeight: 44 }}
                  disabled={submittingPresensi}
                >
                  Batal
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 2, minHeight: 44, fontWeight: 700 }} disabled={submittingPresensi}>
                  {submittingPresensi ? 'Menyimpan...' : 'Catat Hadir'}
                </button>
              </div>
            </form>
          </div>
          );
        })()}

        {/* ─── MODAL INLINE PILIH PERAN PRESENSI ─── */}
        {selectedPerson && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(0,0,0,0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 9999,
              padding: 'var(--space-4)',
              backdropFilter: 'blur(4px)',
            }}
          >
            <div
              className="card"
              style={{
                maxWidth: 380,
                width: '100%',
                maxHeight: '90dvh',
                overflowY: 'auto',
                backgroundColor: 'white',
                borderRadius: 'var(--radius-xl)',
                padding: 'var(--space-5)',
                boxShadow: 'var(--shadow-xl)',
              }}
            >
              <h2 style={{ fontSize: 'var(--text-base)', fontWeight: 'var(--weight-bold)', marginBottom: 4 }}>
                Konfirmasi Presensi
              </h2>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginBottom: 'var(--space-4)' }}>
                {selectedPerson.fullName} (NIM: {selectedPerson.nim})
              </p>

              {presensiError && (
                <div
                  style={{
                    backgroundColor: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    color: '#dc2626',
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-md)',
                    fontSize: 'var(--text-xs)',
                    marginBottom: 'var(--space-3)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <AlertCircle size={14} style={{ flexShrink: 0 }} />
                  <span>{presensiError}</span>
                </div>
              )}

              <div style={{ marginBottom: 'var(--space-4)' }}>
                <label style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)', display: 'block', marginBottom: 8 }}>
                  Pilih Tugas Shift Anda Hari Ini:
                </label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {[
                    {
                      role: 'Kasir' as const,
                      desc: 'Melayani transaksi belanja, laci uang & scanning POS',
                      icon: <ShoppingBag size={16} />,
                      isRestricted: Boolean(takenRolesInCurrentShift.kasirOccupant),
                      restrictedMsg: `Sudah terisi oleh ${takenRolesInCurrentShift.kasirOccupant} (Maks. 1 orang per shift)`,
                      badge: takenRolesInCurrentShift.kasirOccupant ? 'SUDAH TERISI' : 'MAKS. 1 ORANG',
                      badgeColor: takenRolesInCurrentShift.kasirOccupant ? '#dc2626' : 'var(--color-primary)',
                    },
                    {
                      role: 'Admin Shift' as const,
                      desc: 'Koordinator shift, monitoring tim & otorisasi operasional',
                      icon: <ShieldCheck size={16} />,
                      isRestricted: Boolean(takenRolesInCurrentShift.adminOccupant),
                      restrictedMsg: `Sudah terisi oleh ${takenRolesInCurrentShift.adminOccupant} (Maks. 1 orang per shift)`,
                      badge: takenRolesInCurrentShift.adminOccupant ? 'SUDAH TERISI' : 'MAKS. 1 ORANG',
                      badgeColor: takenRolesInCurrentShift.adminOccupant ? '#dc2626' : 'var(--color-primary)',
                    },
                    {
                      role: 'Gudang' as const,
                      desc: 'Logistik, terima barang supplier, cek batch & expired FEFO',
                      icon: <Package size={16} />,
                      isRestricted: false,
                      badge: 'BISA > 1 ORANG',
                      badgeColor: 'var(--color-success)',
                    },
                    {
                      role: 'CS Pelayan' as const,
                      desc: 'Layanan pelanggan toko, display etalase, dan cek makanan basi',
                      icon: <HeartHandshake size={16} />,
                      isRestricted: false,
                      badge: 'BISA > 1 ORANG',
                      badgeColor: 'var(--color-success)',
                    },
                  ].map((item) => {
                    const isSelected = selectedRole === item.role;
                    const isDisabled = item.isRestricted;

                    return (
                      <button
                        key={item.role}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => !isDisabled && setSelectedRole(item.role)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-md)',
                          border: isSelected ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                          backgroundColor: isDisabled
                            ? '#f8fafc'
                            : isSelected
                            ? 'var(--color-primary-light)'
                            : 'white',
                          color: isDisabled
                            ? 'var(--color-text-muted)'
                            : isSelected
                            ? 'var(--color-primary)'
                            : 'var(--color-text)',
                          cursor: isDisabled ? 'not-allowed' : 'pointer',
                          opacity: isDisabled ? 0.65 : 1,
                          textAlign: 'left',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <div style={{ color: isDisabled ? 'var(--color-text-muted)' : isSelected ? 'var(--color-primary)' : 'var(--color-text-muted)' }}>
                          {item.icon}
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-bold)' }}>{item.role}</span>
                            <span style={{
                              fontSize: 9,
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: 999,
                              backgroundColor: isDisabled ? '#fee2e2' : item.badgeColor === 'var(--color-success)' ? 'rgba(34, 197, 94, 0.1)' : 'rgba(59, 130, 246, 0.1)',
                              color: item.badgeColor,
                            }}>
                              {item.badge}
                            </span>
                          </div>
                          <div style={{ fontSize: 10, color: isDisabled ? '#dc2626' : 'var(--color-text-muted)' }}>
                            {isDisabled ? item.restrictedMsg : item.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPerson(null);
                    setSelectedShiftGroup(null);
                  }}
                  className="btn btn-secondary"
                  style={{ flex: 1, padding: 8, fontSize: 'var(--text-xs)' }}
                  disabled={submittingPresensi}
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmPresensi}
                  className="btn btn-primary"
                  style={{ flex: 2, padding: 8, fontSize: 'var(--text-xs)' }}
                  disabled={submittingPresensi}
                >
                  {submittingPresensi ? 'Mencatat...' : 'Konfirmasi Hadir'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ─── MODAL AJUKAN IZIN / SAKIT MANDIRI (PIN-VERIFIED) ─── */}
        {izinPerson && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="self-izin-modal-title"
            onClick={(e) => {
              if (e.target === e.currentTarget && !submittingIzin) {
                closeIzinModal();
              }
            }}
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 9999,
              padding: 'var(--space-4)',
              backdropFilter: 'blur(4px)',
            }}
          >
            <form
              onSubmit={handleSubmitSelfIzin}
              className="card"
              style={{
                maxWidth: 400,
                width: '100%',
                maxHeight: '90dvh',
                overflowY: 'auto',
                backgroundColor: 'white',
                borderRadius: 'var(--radius-xl)',
                padding: 'var(--space-5)',
                boxShadow: 'var(--shadow-xl)',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                <div>
                  <h2
                    id="self-izin-modal-title"
                    style={{ fontSize: 'var(--text-base)', fontWeight: 'var(--weight-bold)', margin: '0 0 4px' }}
                  >
                    Ajukan Izin / Sakit
                  </h2>
                  <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: 0 }}>
                    {izinPerson.fullName} (NIM: {izinPerson.nim})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeIzinModal}
                  disabled={submittingIzin}
                  aria-label="Tutup modal izin"
                  style={{
                    minWidth: 40,
                    minHeight: 40,
                    margin: '-6px -8px 0 0',
                    borderRadius: 'var(--radius-md)',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--color-text-muted)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: submittingIzin ? 'not-allowed' : 'pointer',
                    flexShrink: 0,
                  }}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>

              {!izinPerson.hasPin && (
                <div
                  role="status"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'hsl(214 95% 96%)',
                    border: '1px solid hsl(214 80% 78%)',
                    color: 'hsl(220 75% 28%)',
                    fontSize: 'var(--text-xs)',
                    lineHeight: 1.45,
                    fontWeight: 600,
                  }}
                >
                  <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>
                    Akun Anda belum memiliki PIN keamanan. Lengkapi verifikasi identitas dan buat PIN baru (6–8 angka) untuk langsung mencatat izin hari ini.
                  </span>
                </div>
              )}

              {izinError && (
                <div
                  role="alert"
                  style={{
                    backgroundColor: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    color: '#dc2626',
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-md)',
                    fontSize: 'var(--text-xs)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 6,
                    fontWeight: 600,
                  }}
                >
                  <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{izinError}</span>
                </div>
              )}

              <div>
                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)', marginBottom: 6 }}>
                  Kategori Izin
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {SELF_IZIN_OPTIONS.map((opt) => {
                    const active = izinCategory === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={submittingIzin}
                        onClick={() => setIzinCategory(opt.value)}
                        aria-pressed={active}
                        style={{
                          minHeight: 44,
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-md)',
                          border: active ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                          backgroundColor: active ? 'var(--color-primary-light)' : 'white',
                          color: active ? 'var(--color-primary)' : 'var(--color-text)',
                          fontSize: 'var(--text-xs)',
                          fontWeight: 700,
                          cursor: submittingIzin ? 'not-allowed' : 'pointer',
                          transition: 'border-color 150ms cubic-bezier(0.16, 1, 0.3, 1), background-color 150ms cubic-bezier(0.16, 1, 0.3, 1)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {!izinPerson.hasPin ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div>
                    <label
                      htmlFor={izinNimId}
                      style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)', display: 'block', marginBottom: 4 }}
                    >
                      Verifikasi NIM <span className="required" aria-hidden="true">*</span>
                    </label>
                    <input
                      id={izinNimId}
                      type="text"
                      autoComplete="off"
                      className="form-input"
                      placeholder="Ketik ulang NIM Anda"
                      value={izinVerifyNim}
                      onChange={(e) => {
                        setIzinVerifyNim(e.target.value);
                        if (izinError) setIzinError(null);
                      }}
                      maxLength={20}
                      disabled={submittingIzin}
                      required
                      style={{ minHeight: 44, fontSize: 'var(--text-sm)' }}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={izinNameId}
                      style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)', display: 'block', marginBottom: 4 }}
                    >
                      Verifikasi Nama Lengkap <span className="required" aria-hidden="true">*</span>
                    </label>
                    <input
                      id={izinNameId}
                      type="text"
                      autoComplete="off"
                      className="form-input"
                      placeholder="Ketik nama lengkap sesuai data terdaftar"
                      value={izinVerifyName}
                      onChange={(e) => {
                        setIzinVerifyName(e.target.value);
                        if (izinError) setIzinError(null);
                      }}
                      maxLength={200}
                      disabled={submittingIzin}
                      required
                      style={{ minHeight: 44, fontSize: 'var(--text-sm)' }}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={izinProdiId}
                      style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)', display: 'block', marginBottom: 4 }}
                    >
                      Program Studi <span className="required" aria-hidden="true">*</span>
                    </label>
                    <input
                      id={izinProdiId}
                      type="text"
                      autoComplete="off"
                      className="form-input"
                      placeholder="Contoh: Manajemen / Akuntansi / Informatika"
                      value={izinVerifyProdi}
                      onChange={(e) => {
                        setIzinVerifyProdi(e.target.value);
                        if (izinError) setIzinError(null);
                      }}
                      maxLength={100}
                      disabled={submittingIzin}
                      required
                      style={{ minHeight: 44, fontSize: 'var(--text-sm)' }}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={izinNewPinId}
                      style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)', display: 'block', marginBottom: 4 }}
                    >
                      Buat PIN Baru (6–8 Angka) <span className="required" aria-hidden="true">*</span>
                    </label>
                    <div style={{ position: 'relative' }}>
                      <Lock
                        size={15}
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          left: 'var(--space-3)',
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: 'var(--color-text-muted)',
                          pointerEvents: 'none',
                        }}
                      />
                      <input
                        id={izinNewPinId}
                        name="self_izin_new_pin_no_autofill"
                        type={showIzinNewPin ? 'text' : 'password'}
                        inputMode="numeric"
                        maxLength={8}
                        autoComplete="new-password"
                        className="form-input"
                        placeholder="Buat 6–8 digit PIN pribadi"
                        value={izinNewPin}
                        onChange={(e) => {
                          setIzinNewPin(sanitizePinInput(e.target.value));
                          if (izinError) setIzinError(null);
                        }}
                        disabled={submittingIzin}
                        required
                        style={{
                          minHeight: 44,
                          paddingLeft: 'calc(var(--space-3) + 15px + var(--space-2))',
                          paddingRight: 48,
                          fontFamily: 'var(--font-mono)',
                          letterSpacing: izinNewPin.length > 0 ? (showIzinNewPin ? '0.15em' : '0.25em') : 'normal',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowIzinNewPin((prev) => !prev)}
                        aria-label={showIzinNewPin ? 'Sembunyikan PIN baru' : 'Tampilkan PIN baru'}
                        disabled={submittingIzin}
                        style={{
                          position: 'absolute',
                          right: 4,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--color-text-muted)',
                          cursor: submittingIzin ? 'not-allowed' : 'pointer',
                          minWidth: 44,
                          minHeight: 44,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {showIzinNewPin ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor={izinConfirmNewPinId}
                      style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)', display: 'block', marginBottom: 4 }}
                    >
                      Ulangi PIN Baru <span className="required" aria-hidden="true">*</span>
                    </label>
                    <input
                      id={izinConfirmNewPinId}
                      name="self_izin_confirm_pin_no_autofill"
                      type={showIzinNewPin ? 'text' : 'password'}
                      inputMode="numeric"
                      maxLength={8}
                      autoComplete="new-password"
                      className="form-input"
                      placeholder="Ketik ulang PIN baru"
                      value={izinConfirmNewPin}
                      onChange={(e) => {
                        setIzinConfirmNewPin(sanitizePinInput(e.target.value));
                        if (izinError) setIzinError(null);
                      }}
                      disabled={submittingIzin}
                      required
                      style={{
                        minHeight: 44,
                        fontFamily: 'var(--font-mono)',
                        letterSpacing: izinConfirmNewPin.length > 0 ? (showIzinNewPin ? '0.15em' : '0.25em') : 'normal',
                      }}
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor={izinPinId}
                    style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)', display: 'block', marginBottom: 4 }}
                  >
                    PIN Keamanan (6–8 Angka) <span className="required" aria-hidden="true">*</span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Lock
                      size={15}
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        left: 'var(--space-3)',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--color-text-muted)',
                        pointerEvents: 'none',
                      }}
                    />
                    <input
                      id={izinPinId}
                      name="self_izin_pin_no_autofill"
                      type={showIzinPin ? 'text' : 'password'}
                      inputMode="numeric"
                      maxLength={8}
                      autoComplete="off"
                      className="form-input"
                      placeholder="Masukkan 6–8 digit PIN"
                      value={izinPin}
                      onChange={(e) => {
                        setIzinPin(sanitizePinInput(e.target.value));
                        if (izinError) setIzinError(null);
                      }}
                      disabled={submittingIzin}
                      required
                      style={{
                        minHeight: 44,
                        paddingLeft: 'calc(var(--space-3) + 15px + var(--space-2))',
                        paddingRight: 48,
                        fontFamily: 'var(--font-mono)',
                        letterSpacing: izinPin.length > 0 ? (showIzinPin ? '0.15em' : '0.25em') : 'normal',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowIzinPin((prev) => !prev)}
                      aria-label={showIzinPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                      disabled={submittingIzin}
                      style={{
                        position: 'absolute',
                        right: 4,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--color-text-muted)',
                        cursor: submittingIzin ? 'not-allowed' : 'pointer',
                        minWidth: 44,
                        minHeight: 44,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {showIzinPin ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor={izinNotesId}
                  style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)', display: 'block', marginBottom: 4 }}
                >
                  Alasan Izin <span className="required" aria-hidden="true">*</span>
                </label>
                <input
                  id={izinNotesId}
                  type="text"
                  className="form-input"
                  placeholder="Contoh: Demam sejak pagi / Ada praktikum pengganti"
                  value={izinNotes}
                  onChange={(e) => {
                    setIzinNotes(e.target.value);
                    if (izinError) setIzinError(null);
                  }}
                  minLength={3}
                  maxLength={200}
                  disabled={submittingIzin}
                  required
                  style={{ minHeight: 44, fontSize: 'var(--text-sm)' }}
                />
                <div style={{ fontSize: 10, color: 'var(--color-text-muted)', marginTop: 3 }}>
                  Wajib diisi 3–200 karakter ({izinNotes.trim().length}/200).
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
                <button
                  type="button"
                  onClick={closeIzinModal}
                  className="btn btn-secondary"
                  style={{ flex: 1, minHeight: 44, fontSize: 'var(--text-xs)' }}
                  disabled={submittingIzin}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ flex: 2, minHeight: 44, fontSize: 'var(--text-xs)', fontWeight: 700 }}
                  disabled={submittingIzin}
                >
                  {submittingIzin
                    ? 'Menyimpan...'
                    : !izinPerson.hasPin
                      ? 'Buat PIN & Kirim Izin'
                      : 'Kirim Izin'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ─── TAB 2: LOGIN KHUSUS KASIR (POS) ─── */}
        {activeTab === 'pos' && (
          <div>
            <h1 className="auth-title">Login Kasir Toko (POS)</h1>
            <p className="auth-subtitle">
              Masuk menggunakan NIM terdaftar untuk membuka mesin kasir dan melayani transaksi.
            </p>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-2)',
                padding: 'var(--space-3) var(--space-4)',
                backgroundColor: 'var(--color-primary-light)',
                borderRadius: 'var(--radius-md)',
                marginBottom: 'var(--space-4)',
                fontSize: 'var(--text-xs)',
                color: 'var(--color-primary)',
                fontWeight: 'var(--weight-medium)',
              }}
              role="note"
            >
              <ShoppingCart size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>
                Khusus mahasiswa bertugas Kasir. Petugas Gudang login terpisah via NIM &amp; PIN.
              </span>
            </div>

            {/* Quick Profile Chips — HANYA TAMPIL jika mode demo aktif (?demo=1) */}
            {isDemoMode && (
              <div style={{ marginBottom: 'var(--space-4)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 'bold', color: 'var(--color-primary)' }}>
                    Mode Demo (?demo=1):
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  {[
                    { role: 'Kasir', label: 'Tisya (Kasir)', fullName: 'Tisya Nur Febriani', nim: '02601020', prodi: 'Manajemen' },
                    { role: 'Kasir', label: 'Dwi Lia (Kasir)', fullName: 'Dwi Lia Rahmania', nim: '02401083', prodi: 'Manajemen' },
                  ].map((item) => (
                    <button
                      key={item.nim}
                      type="button"
                      onClick={() => {
                        setForm({
                          fullName: item.fullName,
                          nim: item.nim,
                          programStudi: item.prodi,
                        });
                        resetPinUiState();
                        if (error) setError(null);
                      }}
                      style={{
                        padding: '6px 8px',
                        borderRadius: 'var(--radius-md)',
                        border: form.nim === item.nim ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                        backgroundColor: form.nim === item.nim ? 'var(--color-primary-light)' : 'var(--color-surface, white)',
                        color: form.nim === item.nim ? 'var(--color-primary)' : 'var(--color-text)',
                        fontSize: 11,
                        fontWeight: form.nim === item.nim ? 'bold' : 'normal',
                        cursor: 'pointer',
                        textAlign: 'left',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                aria-live="assertive"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 'var(--space-3)',
                  padding: 'var(--space-3) var(--space-4)',
                  backgroundColor: 'var(--color-error-light)',
                  border: '1px solid var(--color-error)',
                  borderRadius: 'var(--radius-md)',
                  marginBottom: 'var(--space-4)',
                  color: 'var(--color-error)',
                  fontSize: 'var(--text-sm)',
                  fontWeight: 'var(--weight-medium)',
                }}
              >
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <form className="auth-form" onSubmit={handlePosLogin} noValidate>
              <div className="form-group">
                <label className="form-label" htmlFor={nimId}>
                  NIM <span className="required" aria-hidden="true">*</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <Hash
                    size={16}
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      left: 'var(--space-3)',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--color-text-muted)',
                      pointerEvents: 'none',
                    }}
                  />
                  <input
                    id={nimId}
                    type="text"
                    className="form-input"
                    placeholder="Contoh: 02301001"
                    value={form.nim}
                    onChange={handleFormChange('nim')}
                    autoComplete="off"
                    required
                    disabled={isLoading}
                    style={{ paddingLeft: 'calc(var(--space-3) + 16px + var(--space-2))', fontFamily: 'var(--font-mono)' }}
                  />
                </div>
              </div>

              {(matchedEmployeeByNim || isPinLoginMode) && normalizedInputNim.length > 0 && (
                <div
                  role="status"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 'var(--space-2)',
                    padding: 'var(--space-3)',
                    marginBottom: 'var(--space-4)',
                    borderRadius: 'var(--radius-md)',
                    border: isPinLoginMode
                      ? '1px solid hsl(142 71% 45% / 0.3)'
                      : '1px solid hsl(217 91% 60% / 0.25)',
                    backgroundColor: isPinLoginMode
                      ? 'hsl(142 71% 45% / 0.08)'
                      : 'hsl(217 91% 60% / 0.07)',
                    fontSize: 'var(--text-xs)',
                    color: isPinLoginMode ? 'hsl(142 64% 26%)' : 'var(--color-primary)',
                  }}
                >
                  {isPinLoginMode ? (
                    <Lock size={15} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                  ) : (
                    <KeyRound size={15} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                  )}
                  <div style={{ lineHeight: 1.45 }}>
                    <div style={{ fontWeight: 'var(--weight-semibold)' }}>
                      {isPinLoginMode
                        ? `${matchedEmployeeByNim?.fullName ?? `NIM ${form.nim.trim()}`} — PIN Keamanan Aktif`
                        : `Halo ${matchedEmployeeByNim?.fullName ?? ''} — Mode Transisi Lunak`}
                    </div>
                    <div style={{ color: 'var(--color-text-secondary)', marginTop: 2 }}>
                      {isPinLoginMode
                        ? 'Cukup masukkan NIM dan PIN pribadi (6–8 angka) Anda.'
                        : 'Akun belum memiliki PIN. Verifikasi Nama & Prodi untuk masuk, atau sekalian buat PIN di bawah.'}
                    </div>
                  </div>
                </div>
              )}

              {isPinLoginMode ? (
                <div className="form-group">
                  <label className="form-label" htmlFor={pinId}>
                    PIN Keamanan (6–8 Angka) <span className="required" aria-hidden="true">*</span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Lock
                      size={16}
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        left: 'var(--space-3)',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--color-text-muted)',
                        pointerEvents: 'none',
                      }}
                    />
                    <input
                      id={pinId}
                      name="kasir_pin_no_autofill"
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      maxLength={8}
                      className="form-input"
                      placeholder="Masukkan 6–8 digit PIN"
                      value={pin}
                      onChange={(e) => {
                        setPin(sanitizePinInput(e.target.value));
                        if (error) setError(null);
                      }}
                      autoComplete="off"
                      required
                      disabled={isLoading}
                      style={{
                        paddingLeft: 'calc(var(--space-3) + 16px + var(--space-2))',
                        paddingRight: 48,
                        fontFamily: 'var(--font-mono)',
                        letterSpacing: pin.length > 0 ? (showPin ? '0.15em' : '0.25em') : 'normal',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPin((prev) => !prev)}
                      aria-label={showPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                      style={{
                        position: 'absolute',
                        right: 4,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--color-text-muted)',
                        cursor: 'pointer',
                        minWidth: 44,
                        minHeight: 44,
                        padding: 0,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {showPin ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                    </button>
                  </div>
                  <p style={{ marginTop: 6, marginBottom: 0, fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                    Lupa PIN? Minta Dosen / Pengelola untuk reset PIN di menu Karyawan.
                  </p>
                </div>
              ) : (
                <>
                  <div className="form-group">
                    <label className="form-label" htmlFor={nameId}>
                      Nama Lengkap <span className="required" aria-hidden="true">*</span>
                    </label>
                    <div style={{ position: 'relative' }}>
                      <User
                        size={16}
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          left: 'var(--space-3)',
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: 'var(--color-text-muted)',
                          pointerEvents: 'none',
                        }}
                      />
                      <input
                        id={nameId}
                        name="kasir_fullname_no_autofill"
                        type="text"
                        className="form-input"
                        placeholder="Nama lengkap sesuai jadwal"
                        value={form.fullName}
                        onChange={handleFormChange('fullName')}
                        autoComplete="off"
                        autoCapitalize="words"
                        autoCorrect="off"
                        spellCheck="false"
                        data-lpignore="true"
                        data-1p-ignore="true"
                        data-form-type="other"
                        required
                        disabled={isLoading}
                        style={{ paddingLeft: 'calc(var(--space-3) + 16px + var(--space-2))' }}
                      />
                    </div>
                  </div>

                  <div className="form-group">
                    <label className="form-label" htmlFor={prodiId}>
                      Program Studi <span className="required" aria-hidden="true">*</span>
                    </label>
                    <div style={{ position: 'relative' }}>
                      <GraduationCap
                        size={16}
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          left: 'var(--space-3)',
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: 'var(--color-text-muted)',
                          pointerEvents: 'none',
                        }}
                      />
                      <input
                        id={prodiId}
                        type="text"
                        className="form-input"
                        placeholder="Contoh: Manajemen"
                        value={form.programStudi}
                        onChange={handleFormChange('programStudi')}
                        autoComplete="off"
                        required
                        disabled={isLoading}
                        style={{ paddingLeft: 'calc(var(--space-3) + 16px + var(--space-2))' }}
                      />
                    </div>
                  </div>

                  <div
                    style={{
                      marginBottom: 'var(--space-4)',
                      padding: 'var(--space-3)',
                      borderRadius: 'var(--radius-md)',
                      border: wantSetupPin
                        ? '1px solid var(--color-primary)'
                        : '1px dashed var(--color-border)',
                      backgroundColor: wantSetupPin
                        ? 'hsl(217 91% 60% / 0.05)'
                        : 'var(--color-surface, #fff)',
                      transition: 'border-color 0.15s ease, background-color 0.15s ease',
                    }}
                  >
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 'var(--space-2)',
                        cursor: 'pointer',
                        fontSize: 'var(--text-xs)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={wantSetupPin}
                        onChange={(e) => {
                          setWantSetupPin(e.target.checked);
                          if (!e.target.checked) {
                            setNewPin('');
                            setConfirmNewPin('');
                          }
                          if (error) setError(null);
                        }}
                        disabled={isLoading}
                        style={{ marginTop: 2 }}
                      />
                      <span>
                        <strong style={{ display: 'block', color: 'var(--color-text)' }}>
                          Sekaligus buat PIN pribadi (6–8 angka)
                        </strong>
                        <span style={{ color: 'var(--color-text-muted)' }}>
                          Opsional (masa transisi). Setelah dibuat, login berikutnya cukup NIM + PIN.
                        </span>
                      </span>
                    </label>

                    {wantSetupPin && (
                      <div style={{ marginTop: 'var(--space-3)', display: 'grid', gap: 'var(--space-3)' }}>
                        <div>
                          <label className="form-label" htmlFor={newPinId} style={{ fontSize: 'var(--text-xs)' }}>
                            PIN Baru (6–8 Angka) <span className="required" aria-hidden="true">*</span>
                          </label>
                          <div style={{ position: 'relative' }}>
                            <Lock
                              size={15}
                              aria-hidden="true"
                              style={{
                                position: 'absolute',
                                left: 'var(--space-3)',
                                top: '50%',
                                transform: 'translateY(-50%)',
                                color: 'var(--color-text-muted)',
                                pointerEvents: 'none',
                              }}
                            />
                            <input
                              id={newPinId}
                              name="kasir_new_pin_no_autofill"
                              type={showNewPin ? 'text' : 'password'}
                              inputMode="numeric"
                              maxLength={8}
                              className="form-input"
                              placeholder="Minimal 6 digit angka"
                              value={newPin}
                              onChange={(e) => {
                                setNewPin(sanitizePinInput(e.target.value));
                                if (error) setError(null);
                              }}
                              autoComplete="new-password"
                              disabled={isLoading}
                              style={{
                                paddingLeft: 'calc(var(--space-3) + 16px + var(--space-2))',
                                paddingRight: 48,
                                fontFamily: 'var(--font-mono)',
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => setShowNewPin((prev) => !prev)}
                              aria-label={showNewPin ? 'Sembunyikan PIN baru' : 'Tampilkan PIN baru'}
                              style={{
                                position: 'absolute',
                                right: 4,
                                top: '50%',
                                transform: 'translateY(-50%)',
                                border: 'none',
                                background: 'transparent',
                                color: 'var(--color-text-muted)',
                                cursor: 'pointer',
                                minWidth: 44,
                                minHeight: 44,
                                padding: 0,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              {showNewPin ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="form-label" htmlFor={confirmPinId} style={{ fontSize: 'var(--text-xs)' }}>
                            Ulangi PIN Baru <span className="required" aria-hidden="true">*</span>
                          </label>
                          <div style={{ position: 'relative' }}>
                            <KeyRound
                              size={15}
                              aria-hidden="true"
                              style={{
                                position: 'absolute',
                                left: 'var(--space-3)',
                                top: '50%',
                                transform: 'translateY(-50%)',
                                color: 'var(--color-text-muted)',
                                pointerEvents: 'none',
                              }}
                            />
                            <input
                              id={confirmPinId}
                              name="kasir_confirm_pin_no_autofill"
                              type={showNewPin ? 'text' : 'password'}
                              inputMode="numeric"
                              maxLength={8}
                              className="form-input"
                              placeholder="Ketik ulang 6–8 digit PIN"
                              value={confirmNewPin}
                              onChange={(e) => {
                                setConfirmNewPin(sanitizePinInput(e.target.value));
                                if (error) setError(null);
                              }}
                              autoComplete="new-password"
                              disabled={isLoading}
                              style={{
                                paddingLeft: 'calc(var(--space-3) + 16px + var(--space-2))',
                                fontFamily: 'var(--font-mono)',
                              }}
                            />
                          </div>
                        </div>
                        <p style={{ margin: 0, fontSize: 11, color: 'var(--color-text-muted)' }}>
                          Hindari PIN yang sama dengan NIM atau urutan mudah ditebak.
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}

              <button
                type="submit"
                className={`btn btn-primary btn-full btn-lg ${isLoading ? 'btn-loading' : ''}`}
                disabled={isLoading}
                aria-busy={isLoading}
                style={{ marginTop: 'var(--space-2)' }}
              >
                {!isLoading && (
                  <>
                    <LogIn size={20} aria-hidden="true" />
                    {isPinLoginMode
                      ? 'Masuk POS dengan PIN'
                      : wantSetupPin
                        ? 'Masuk & Simpan PIN Baru'
                        : 'Buka Sistem Kasir (POS)'}
                  </>
                )}
              </button>
            </form>

            {/* Banner Pemisah Portal Gudang (NIM + PIN) */}
            <div
              style={{
                marginTop: 'var(--space-5)',
                padding: 'var(--space-3) var(--space-4)',
                backgroundColor: 'hsl(142 71% 45% / 0.08)',
                border: '1px solid hsl(142 71% 45% / 0.25)',
                borderRadius: 'var(--radius-lg)',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 'var(--space-3)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--color-primary)',
                    color: 'white',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Boxes size={18} />
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--color-text)' }}>
                    Petugas Gudang &amp; Logistik?
                  </div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                    Login terpisah via NIM &amp; PIN Mandiri
                  </div>
                </div>
              </div>
              <Link
                href="/gudang/login"
                className="btn btn-sm btn-primary"
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  padding: '6px 12px',
                  minHeight: 44,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                Portal Gudang →
              </Link>
            </div>
          </div>
        )}

        {/* Back to admin login */}
        <div
          style={{
            marginTop: 'var(--space-6)',
            paddingTop: 'var(--space-5)',
            borderTop: '1px solid var(--color-border)',
            textAlign: 'center',
          }}
        >
          <a
            href="/login"
            className="text-sm text-muted"
            style={{
              color: 'var(--color-text-muted)',
              textDecoration: 'none',
              fontWeight: 'var(--weight-medium)',
              transition: 'color var(--duration-fast)',
            }}
          >
            ← Login Pengelola (Admin Kasir &amp; Manager Dosen)
          </a>
        </div>
      </main>
    </div>
  );
}
