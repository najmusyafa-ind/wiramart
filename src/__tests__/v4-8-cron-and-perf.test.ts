import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getWibDayBounds,
  pickMatchingScheduleSlot,
} from '@/lib/services/attendanceLatenessService';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = path.resolve(
  CURRENT_DIR,
  '../lib/db/migration_v4_8_perf_indexes.sql',
);
const SCHEMA_PATH = path.resolve(CURRENT_DIR, '../lib/db/schema.ts');

const EXPECTED_V4_8_INDEXES = [
  'idx_products_active_category_name',
  'idx_products_perishable_sweep',
  'idx_shifts_employee_clock_in',
  'idx_shifts_active_open',
  'idx_trx_real_created_status',
  'idx_trx_shift_completed_real',
  'idx_shift_cash_movements_atk_created',
  'idx_discount_policies_active_valid',
  'idx_discount_policies_report',
  'idx_stock_batches_active_expiry',
  'idx_stock_receive_drafts_submitted_due',
] as const;

describe('v4.8 Cron & Performance — Pure Unit Tests', () => {
  describe('getWibDayBounds', () => {
    it('menghitung rentang UTC tepat [2026-12-29T17:00:00.000Z, 2026-12-30T17:00:00.000Z) untuk 2026-12-30 WIB', () => {
      const { startUtc, endExclusiveUtc } = getWibDayBounds('2026-12-30');
      assert.equal(startUtc.toISOString(), '2026-12-29T17:00:00.000Z');
      assert.equal(endExclusiveUtc.toISOString(), '2026-12-30T17:00:00.000Z');
      assert.equal(endExclusiveUtc.getTime() - startUtc.getTime(), 24 * 60 * 60 * 1_000);
    });

    it('menangani batas akhir tahun kalender dengan presisi', () => {
      const { startUtc, endExclusiveUtc } = getWibDayBounds('2026-12-31');
      assert.equal(startUtc.toISOString(), '2026-12-30T17:00:00.000Z');
      assert.equal(endExclusiveUtc.toISOString(), '2026-12-31T17:00:00.000Z');
    });

    it('menolak format tanggal tidak valid', () => {
      assert.throws(() => getWibDayBounds('not-a-date'));
    });
  });

  describe('pickMatchingScheduleSlot', () => {
    const doubleSlots = [
      { id: 'slot-pagi', slotStart: '07:30', slotEnd: '11:30' },
      { id: 'slot-siang', slotStart: '11:30', slotEnd: '15:00' },
    ] as const;

    it('mengembalikan null untuk daftar slot kosong', () => {
      const res = pickMatchingScheduleSlot([], new Date('2026-12-30T01:00:00.000Z'), 'PAGI');
      assert.equal(res, null);
    });

    it('mengembalikan satu-satunya slot jika hanya tersedia 1 slot', () => {
      const single = [{ id: 'only', slotStart: '08:00', slotEnd: '11:30' }] as const;
      const res = pickMatchingScheduleSlot(
        single,
        new Date('2026-12-30T07:00:00.000Z'),
        'SIANG',
      );
      assert.equal(res?.id, 'only');
    });

    it('memprioritaskan sessionType eksplisit PAGI vs SIANG pada hari dengan 2 slot', () => {
      // Shift Siang dibuka lebih awal 10:45 WIB (03:45 UTC) tetapi sessionType eksplisit SIANG
      const earlySiangClockIn = new Date('2026-12-30T03:45:00.000Z');
      const siangPick = pickMatchingScheduleSlot(doubleSlots, earlySiangClockIn, 'SIANG');
      assert.equal(siangPick?.id, 'slot-siang');

      // Shift Pagi eksplisit walau clock-in terlambat di jam 11:10 WIB (04:10 UTC)
      const latePagiClockIn = new Date('2026-12-30T04:10:00.000Z');
      const pagiPick = pickMatchingScheduleSlot(doubleSlots, latePagiClockIn, 'PAGI');
      assert.equal(pagiPick?.id, 'slot-pagi');
    });

    it('memilih slot berdasarkan jendela [slotStart - 60m, slotEnd] bila sessionType kosong', () => {
      // 06:45 WIB = 23:45 UTC hari sebelumnya -> masuk jendela Pagi [06:30, 11:30]
      const morningEarly = new Date('2026-12-29T23:45:00.000Z');
      assert.equal(pickMatchingScheduleSlot(doubleSlots, morningEarly, null)?.id, 'slot-pagi');

      // 12:15 WIB = 05:15 UTC -> masuk jendela Siang [10:30, 15:00]
      const afternoon = new Date('2026-12-30T05:15:00.000Z');
      assert.equal(pickMatchingScheduleSlot(doubleSlots, afternoon, undefined)?.id, 'slot-siang');

      // 11:00 WIB = 04:00 UTC -> berada di irisan [06:30..11:30] & [10:30..15:00], lebih dekat ke start 11:30
      const overlap = new Date('2026-12-30T04:00:00.000Z');
      assert.equal(pickMatchingScheduleSlot(doubleSlots, overlap, null)?.id, 'slot-siang');
    });

    it('fallback ke slot dengan jarak |clockIn - slotStart| terkecil saat di luar semua jendela', () => {
      // 05:00 WIB (22:00 UTC) -> lebih dekat ke 07:30 dibanding 11:30
      const veryEarly = new Date('2026-12-29T22:00:00.000Z');
      assert.equal(pickMatchingScheduleSlot(doubleSlots, veryEarly, null)?.id, 'slot-pagi');

      // 17:00 WIB (10:00 UTC) -> lebih dekat ke 11:30 dibanding 07:30
      const veryLate = new Date('2026-12-30T10:00:00.000Z');
      assert.equal(pickMatchingScheduleSlot(doubleSlots, veryLate, null)?.id, 'slot-siang');
    });
  });

  describe('auto-close-shift PASS 2 date-window regression (anti false-Alpha)', () => {
    it('mendeteksi shift kemarin walau sudah ada shift lebih baru hari ini', () => {
      const employeeShifts = [
        { id: 'shift-yesterday', clockIn: new Date('2026-12-29T01:00:00.000Z') }, // 2026-12-29 08:00 WIB
        { id: 'shift-today', clockIn: new Date('2026-12-30T00:30:00.000Z') }, // 2026-12-30 07:30 WIB
      ];

      // Simulasi logika PASS 2 dengan rentang [startUtc, endExclusiveUtc)
      const { startUtc, endExclusiveUtc } = getWibDayBounds('2026-12-29');
      const shiftOnYesterday = employeeShifts.find(
        (s) => s.clockIn >= startUtc && s.clockIn < endExclusiveUtc,
      );

      assert.ok(shiftOnYesterday, 'Shift kemarin wajib ditemukan walau ada shift hari ini');
      assert.equal(shiftOnYesterday.id, 'shift-yesterday');
    });

    it('menjaga ketepatan batas inklusif startUtc dan eksklusif endExclusiveUtc di tengah malam WIB', () => {
      const { startUtc, endExclusiveUtc } = getWibDayBounds('2026-12-29');
      const justBeforeStart = new Date('2026-12-28T16:59:59.999Z'); // 2026-12-28 23:59:59.999 WIB
      const exactStart = new Date('2026-12-28T17:00:00.000Z'); // 2026-12-29 00:00:00.000 WIB
      const exactEnd = new Date('2026-12-29T17:00:00.000Z'); // 2026-12-30 00:00:00.000 WIB

      const inWindow = (d: Date) => d >= startUtc && d < endExclusiveUtc;
      assert.equal(inWindow(justBeforeStart), false);
      assert.equal(inWindow(exactStart), true);
      assert.equal(inWindow(exactEnd), false);
    });
  });

  describe('migration_v4_8_perf_indexes.sql & schema.ts parity', () => {
    it('berisi tepat 11 CREATE INDEX CONCURRENTLY IF NOT EXISTS dipisah -- @@ tanpa DROP/RENAME/BEGIN/COMMIT', () => {
      const sqlContent = fs.readFileSync(MIGRATION_PATH, 'utf8');
      const parts = sqlContent
        .split(/^-- @@\s*$/m)
        .map((p) => p.trim())
        .filter(Boolean);

      assert.equal(parts.length, 11, `Harus ada tepat 11 bagian SQL, ditemukan ${parts.length}`);

      for (const [idx, part] of parts.entries()) {
        assert.match(
          part,
          /CREATE INDEX CONCURRENTLY IF NOT EXISTS\s+idx_[a-z0-9_]+/i,
          `Bagian ${idx + 1} wajib menggunakan CREATE INDEX CONCURRENTLY IF NOT EXISTS`,
        );
      }

      for (const indexName of EXPECTED_V4_8_INDEXES) {
        const matches = sqlContent.match(new RegExp(`\\b${indexName}\\b`, 'g')) ?? [];
        assert.equal(
          matches.length,
          1,
          `Indeks ${indexName} harus didefinisikan tepat 1 kali di migration_v4_8_perf_indexes.sql`,
        );
      }

      assert.doesNotMatch(sqlContent, /\bDROP\b/i, 'Migrasi dilarang mengandung DROP');
      assert.doesNotMatch(sqlContent, /\bRENAME\b/i, 'Migrasi dilarang mengandung RENAME');
      assert.doesNotMatch(
        sqlContent,
        /\bBEGIN\s*;/i,
        'CREATE INDEX CONCURRENTLY dilarang dibungkus BEGIN;',
      );
      assert.doesNotMatch(
        sqlContent,
        /\bCOMMIT\s*;/i,
        'CREATE INDEX CONCURRENTLY dilarang dibungkus COMMIT;',
      );
    });

    it('seluruh 11 indeks v4.8 tercermin di Drizzle schema.ts', () => {
      const schemaContent = fs.readFileSync(SCHEMA_PATH, 'utf8');
      for (const indexName of EXPECTED_V4_8_INDEXES) {
        assert.ok(
          schemaContent.includes(`'${indexName}'`),
          `Indeks ${indexName} harus tercermin di src/lib/db/schema.ts`,
        );
      }
    });
  });
});
