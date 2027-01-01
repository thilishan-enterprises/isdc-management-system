import { getNavigationTitle } from "@/lib/navigation";

export type AppHeaderMetadata = {
  title: string;
  subtitle?: string;
};

// Edit page titles and subtitles here. The most specific matching path wins.
const appHeaderRoutes: ReadonlyArray<AppHeaderMetadata & { path: string }> = [
  {
    path: "/sales/employee-commissions",
    title: "Employees",
    subtitle: "Review employee duties, commissions and payment status.",
  },
  {
    path: "/sales/product-commissions/workbook/history",
    title: "Employees",
    subtitle: "Review product commission workbook updates.",
  },
  {
    path: "/sales/product-commissions/workbook",
    title: "Employees",
    subtitle: "Update future product commissions from Excel.",
  },
  {
    path: "/sales/product-commissions",
    title: "Employees",
    subtitle: "Maintain product commissions for future sales.",
  },
  {
    path: "/employees/commissions/settings",
    title: "Commission Settings",
    subtitle: "Configure future commission defaults and settlement activation.",
  },
  {
    path: "/employees/commissions",
    title: "Employee Commissions",
    subtitle: "Review employee commission activity and payment history.",
  },
  {
    path: "/customers/import/history",
    title: "Customer Import History",
    subtitle: "Review customer import progress, outcomes and counts.",
  },
  {
    path: "/customers/import",
    title: "Import Customers",
    subtitle: "Validate and import customer records from Excel or CSV files.",
  },
  {
    path: "/sales/new",
    title: "New Sale Registration",
    subtitle:
      "Register a customer purchase and configure its installment plan.",
  },
  {
    path: "/customers/new",
    title: "New Customer",
    subtitle:
      "Register and maintain customer's personal & contact information.",
  },
  {
    path: "/customers",
    title: "Customer Directory",
    subtitle: "Search, filter and manage registered customer records.",
  },
  {
    path: "/dashboard",
    title: "Dashboard",
    subtitle: "A snapshot of your current business performance.",
  },
  {
    path: "/collections",
    title: "Collections",
    subtitle: "Track installment collections and payment activity.",
  },
  {
    path: "/sales",
    title: "Sales",
    subtitle: "Manage sales, installment schedules and payment balances.",
  },
  {
    path: "/products/stock",
    title: "Stock Management",
    subtitle: "Receive inventory stock and record reviewed adjustments.",
  },
  {
    path: "/products/import/history",
    title: "Import History",
    subtitle: "Review committed product and stock receipt imports.",
  },
  {
    path: "/products/movements",
    title: "Stock Movements",
    subtitle: "Review inventory receipts, adjustments and sale movements.",
  },
  {
    path: "/products/categories",
    title: "Categories",
    subtitle: "Manage product categories and their associated inventory.",
  },
  {
    path: "/products/brands",
    title: "Brands",
    subtitle: "Manage brands and their associated inventory variants.",
  },
  {
    path: "/products",
    title: "Products",
    subtitle: "Manage product inventory, pricing and availability.",
  },
  {
    path: "/employees",
    title: "Employees",
    subtitle: "Manage employee profiles, daily assignments and attendance.",
  },
  {
    path: "/vehicles",
    title: "Vehicles",
    subtitle: "Manage vehicle records used by the business.",
  },
  {
    path: "/users",
    title: "Users",
    subtitle: "Manage application users and their access.",
  },
  {
    path: "/settings",
    title: "Settings",
    subtitle: "Configure application preferences and system options.",
  },
];

export function getAppHeaderMetadata(pathname: string): AppHeaderMetadata {
  const route = appHeaderRoutes
    .filter(
      (item) => pathname === item.path || pathname.startsWith(`${item.path}/`),
    )
    .sort((first, second) => second.path.length - first.path.length)[0];

  if (route) {
    return {
      title: route.title,
      subtitle: route.subtitle?.trim() || undefined,
    };
  }

  return { title: getNavigationTitle(pathname) };
}
