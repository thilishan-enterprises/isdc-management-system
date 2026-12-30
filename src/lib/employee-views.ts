import type { Prisma } from "@/generated/prisma/client";
import { collectionDate, collectionDay } from "@/lib/collection-money";
import { employeeMonth, dateText } from "@/lib/employee-dates";
import { prisma } from "@/lib/prisma";

export const validEmployeeId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,150}$/.test(id);
export function employeeWhere(term: string): Prisma.EmployeeWhereInput {
  const contains = term.trim().slice(0, 100);
  return contains ? { OR: [{ fullName: { contains, mode: "insensitive" } }, { nic: { contains } },
    { mobile: { contains } }, { additionalMobile: { contains } }, { id: { contains } }] } : {};
}

export async function employeeActivity(id: string, month: ReturnType<typeof employeeMonth>) {
  const { start, end } = month;
  const dates = { gte: start, lt: end };
  const payments = { gte: collectionDate(dateText(start))!, lt: collectionDate(dateText(end))! };
  const [assignments, attendance, sales, collections, commissions, collectionCommissions, driverDays] = await Promise.all([
    prisma.employeeAssignment.findMany({ where: { employeeId: id, day: dates }, include: { taskType: true }, orderBy: [{ day: "asc" }, { id: "asc" }] }),
    prisma.employeeAttendance.findMany({ where: { employeeId: id, day: dates } }),
    prisma.sale.groupBy({ by: ["saleDate"], where: { salesEmployeeId: id, saleDate: dates }, _count: { _all: true },
      _sum: { totalAmount: true, advancePayment: true } }),
    prisma.payment.groupBy({ by: ["paymentDate"], where: { collectedById: id, paymentDate: payments, status: "POSTED" },
      _count: { _all: true }, _sum: { amount: true } }),
    prisma.employeeCommissionSource.groupBy({ by: ["businessDate"], where: { employeeId: id, businessDate: dates },
      _count: { _all: true, amount: true }, _sum: { amount: true } }),
    prisma.employeeCollectionCommission.groupBy({ by: ["businessDate"], where: { employeeId: id, businessDate: dates },
      _sum: { amount: true } }),
    prisma.employeeDriverDay.findMany({ where: { employeeId: id, day: dates, assigned: true },
      select: { day: true, amount: true, source: true } }),
  ]);
  return month.days.map(day => ({
    day,
    assignments: assignments.filter(row => dateText(row.day) === day),
    attendance: attendance.find(row => dateText(row.day) === day),
    sales: sales.filter(row => dateText(row.saleDate) === day),
    collections: collections.filter(row => collectionDay(row.paymentDate) === day),
    commission: commissions.find(row => dateText(row.businessDate) === day),
    collectionCommission: collectionCommissions.find(row => dateText(row.businessDate) === day)?._sum.amount,
    driver: driverDays.find(row => dateText(row.day) === day),
  }));
}

const salesWhere = (id: string, month: ReturnType<typeof employeeMonth>) => ({ salesEmployeeId: id, saleDate: { gte: month.start, lt: month.end } });
export async function employeeSalesPage(id: string, month: ReturnType<typeof employeeMonth>, params: Parameters<typeof directoryWindow>[0]) {
  const where = salesWhere(id, month);
  const window = directoryWindow(params, await prisma.sale.count({ where }));
  return { records: await employeeSales(id, month, window.skip, window.take), window };
}
export function employeeSales(id: string, month: ReturnType<typeof employeeMonth>, skip: number, take: number) {
  return prisma.sale.findMany({ where: salesWhere(id, month), skip, take,
    orderBy: [{ saleDate: "desc" }, { id: "asc" }], select: {
      id: true, billNumber: true, saleDate: true, totalAmount: true, advancePayment: true, status: true,
      customer: { select: { fullName: true } }, customerSnapshot: { select: { fullName: true } },
    } });
}

const collectionsWhere = (id: string, month: ReturnType<typeof employeeMonth>) => ({ collectedById: id, paymentDate: {
    gte: collectionDate(dateText(month.start))!, lt: collectionDate(dateText(month.end))!,
  }, saleId: { not: null } });
export async function employeeCollectionsPage(id: string, month: ReturnType<typeof employeeMonth>, params: Parameters<typeof directoryWindow>[0]) {
  const where = collectionsWhere(id, month);
  const window = directoryWindow(params, await prisma.payment.count({ where }));
  return { records: await employeeCollections(id, month, window.skip, window.take), window };
}
export function employeeCollections(id: string, month: ReturnType<typeof employeeMonth>, skip: number, take: number) {
  return prisma.payment.findMany({ where: collectionsWhere(id, month), skip, take, orderBy: [{ paymentDate: "desc" }, { id: "asc" }], select: {
    id: true, paymentDate: true, amount: true, method: true, status: true, collectionBatchId: true,
    collectionBatch: { select: { kind: true, enteredBy: { select: { username: true } } } },
    sale: { select: { billNumber: true, salesEmployee: { select: { fullName: true } },
      customer: { select: { fullName: true } }, customerSnapshot: { select: { fullName: true } } } },
  } });
}
import { directoryWindow } from "./directory-pagination";
