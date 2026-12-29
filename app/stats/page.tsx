"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "@/app/lib/supabase";
import Link from "next/link";

const roundTo1 = (num: number) => Math.round(num * 10) / 10;

const formatLocalDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const parseNumericValue = (val: any): number => {
  if (val === null || val === undefined || val === "") return 0;
  const cleaned = Number(String(val).replace(/,/g, "").trim());
  return isNaN(cleaned) ? 0 : cleaned;
};

const getPurchaseUnitPrice = (item: any) => {
  const candidates = [item?.purchase_price, item?.price, item?.unit_price, item?.supply_price];
  for (const val of candidates) {
    if (val !== null && val !== undefined && val !== "" && !isNaN(parseNumericValue(val))) {
      return parseNumericValue(val);
    }
  }
  return 0;
};

const getSaleAmount = (s: any) => {
  const totalAmt = Number(s.total_amount);
  if (s.total_amount !== null && s.total_amount !== undefined && s.total_amount !== "" && !isNaN(totalAmt)) {
    return totalAmt;
  }
  const amt = Number(s.amount);
  if (s.amount !== null && s.amount !== undefined && s.amount !== "" && !isNaN(amt)) {
    return amt;
  }
  if (Array.isArray(s.items)) {
    return s.items.reduce(
      (sum: number, item: any) => sum + Math.round((Number(item.price) || 0) * (Number(item.quantity) || 1)),
      0
    );
  }
  return 0;
};

interface ProductCatalogItem {
  key: string;
  displayName: string;
  baseName: string;
  optionName: string;
  productId: string | null;
}

interface ProductSalesLog {
  txId: string;
  date: string;
  patientName: string;
  paymentMethod: string;
  qty: number;
  unitPrice: number;
  amount: number;
  memo: string;
}

interface ProductPurchaseLog {
  txId: string;
  date: string;
  manufacturer: string;
  qty: number;
  unitPrice: number;
  amount: number;
  memo: string;
}

interface ProductStatEntry extends ProductCatalogItem {
  salesQty: number;
  salesAmt: number;
  salesTxIds: Set<string>;
  salesLogs: ProductSalesLog[];
  purchaseQty: number;
  purchaseAmt: number;
  purchaseTxIds: Set<string>;
  purchaseLogs: ProductPurchaseLog[];
}

const calculatePatientCumulativeSales = (patientsList: any[], salesList: any[]) => {
  if (patientsList.length === 0 || salesList.length === 0) return [];

  const patientIdSet = new Set(patientsList.map(p => String(p.id)));

  const groups: Record<
    string,
    {
      repPatient: any;
      memberIds: Set<string>;
      memberNames: Set<string>;
      totalAmt: number;
      count: number;
    }
  > = {};

  patientsList.forEach(p => {
    const hasValidRep = p.representative_id && patientIdSet.has(String(p.representative_id));
    const repId = hasValidRep ? String(p.representative_id) : String(p.id);
    const repPatient = hasValidRep
      ? patientsList.find(pt => String(pt.id) === repId) || p
      : p;

    if (!groups[repId]) {
      groups[repId] = {
        repPatient,
        memberIds: new Set<string>(),
        memberNames: new Set<string>(),
        totalAmt: 0,
        count: 0,
      };
    }

    groups[repId].memberIds.add(String(p.id));
    if (p.name && p.name.trim()) {
      groups[repId].memberNames.add(p.name.trim());
    }
  });

  const groupList = Object.values(groups);

  salesList.forEach(s => {
    const amt = s.computed_amount ?? getSaleAmount(s);
    const sPatientId = s.patient_id ? String(s.patient_id) : null;
    const sPatientName = (s.patient_name || "").trim();

    let matchedGroup = sPatientId
      ? groupList.find(g => g.memberIds.has(sPatientId))
      : undefined;

    if (!matchedGroup && sPatientName && (!sPatientId || !patientIdSet.has(sPatientId))) {
      matchedGroup = groupList.find(g => g.memberNames.has(sPatientName));
    }

    if (matchedGroup) {
      matchedGroup.totalAmt += amt;
      matchedGroup.count += 1;
    }
  });

  return groupList
    .filter(g => g.totalAmt > 0 || g.count > 0)
    .map(g => ({
      key: String(g.repPatient.id),
      patient: g.repPatient,
      patientId: g.repPatient.id,
      name: g.repPatient.name,
      customId: g.repPatient.custom_id,
      totalAmt: g.totalAmt,
      count: g.count,
    }))
    .sort((a, b) => b.totalAmt - a.totalAmt);
};

export default function StatsPage() {
  const [patients, setPatients] = useState<any[]>([]);
  const [consultations, setConsultations] = useState<any[]>([]);
  const [salesRecords, setSalesRecords] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [purchaseRecords, setPurchaseRecords] = useState<any[]>([]);
  const [currentDate, setCurrentDate] = useState<Date | null>(null);

  const [activeTab, setActiveTab] = useState<"overview" | "ranking" | "product">("overview");
  const [periodFilter, setPeriodFilter] = useState("6months");
  const [showAllRankingAll, setShowAllRankingAll] = useState(false);
  const [showAllRanking3M, setShowAllRanking3M] = useState(false);

  // 제품 판매/사입 분석 탭 상태
  const [productStartDate, setProductStartDate] = useState("");
  const [productEndDate, setProductEndDate] = useState("");
  const [selectedProductKey, setSelectedProductKey] = useState<string | null>(null);
  const [productSearch, setProductSearch] = useState("");
  const [isProductDropdownOpen, setIsProductDropdownOpen] = useState(false);
  const [productSortBy, setProductSortBy] = useState<"salesQty" | "purchaseQty" | "salesAmt" | "purchaseAmt" | "name">("salesQty");
  const [onlyActiveProducts, setOnlyActiveProducts] = useState(true);
  const productDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const now = new Date();
    setCurrentDate(now);
    // 제품 분석 탭 기본 기간: 이번 달 1일 ~ 오늘
    setProductStartDate(formatLocalDate(new Date(now.getFullYear(), now.getMonth(), 1)));
    setProductEndDate(formatLocalDate(now));
    fetchData();
  }, []);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (productDropdownRef.current && !productDropdownRef.current.contains(e.target as Node)) {
        setIsProductDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const fetchData = async () => {
    // 1. 환자 데이터 로딩
    const { data: pData } = await supabase.from("patients").select("*").order("created_at");
    if (pData) setPatients(pData);

    // 2. 상담 데이터 로딩 (상담 건수 추이용)
    const { data: cData, error: cError } = await supabase
      .from("consultations")
      .select("*, patients(name, phone, custom_id, gender, birth_year)")
      .order("created_at", { ascending: false });

    if (cError) console.error("상담 데이터 로딩 에러:", cError.message);
    if (cData) {
      const processed = cData.map((c: any) => {
        const consultDateStr = c.consultation_date || c.created_at?.split("T")[0];
        return { ...c, consult_date_str: consultDateStr };
      });
      setConsultations(processed);
    }

    // 3. 판매관리 데이터 로딩 (매출 및 판매 건수 추이용)
    const { data: sData, error: sError } = await supabase
      .from("sales")
      .select("*")
      .order("created_at", { ascending: false });

    if (sError) console.error("판매 데이터 로딩 에러:", sError.message);
    if (sData) {
      const processedSales = sData.map((s: any) => {
        const saleDateStr = s.sale_date || s.created_at?.split("T")[0] || "";
        return {
          ...s,
          sale_date_str: saleDateStr,
          computed_amount: getSaleAmount(s),
        };
      });
      setSalesRecords(processedSales);
    }

    // 4. 제품 목록 데이터 로딩 (제품 판매/사입 분석용)
    const { data: prData, error: prError } = await supabase.from("products").select("*");
    if (prError) console.error("제품 데이터 로딩 에러:", prError.message);
    if (prData) setProducts(prData);

    // 5. 사입(매입) 내역 데이터 로딩 (제품 판매/사입 분석용)
    const { data: purData, error: purError } = await supabase
      .from("purchases")
      .select("*")
      .order("created_at", { ascending: false });

    if (purError) console.error("사입 데이터 로딩 에러:", purError.message);
    if (purData) {
      const processedPurchases = purData.map((p: any) => {
        const purchaseDateStr = p.purchase_date || p.created_at?.split("T")[0] || "";
        return {
          ...p,
          purchase_date_str: purchaseDateStr,
        };
      });
      setPurchaseRecords(processedPurchases);
    }
  };

  // 고객별 누적 판매 랭킹 (전체)
  const customerSalesRankingAll = useMemo(
    () => calculatePatientCumulativeSales(patients, salesRecords),
    [patients, salesRecords]
  );

  const totalSalesSumAll = useMemo(
    () => customerSalesRankingAll.reduce((sum, c) => sum + c.totalAmt, 0),
    [customerSalesRankingAll]
  );

  // 고객별 누적 판매 랭킹 (최근 3개월)
  const customerSalesRanking3Months = useMemo(() => {
    if (!currentDate) return [];

    const threeMonthsAgo = new Date(currentDate);
    threeMonthsAgo.setHours(0, 0, 0, 0);
    threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);

    const recentSales = salesRecords.filter(s => {
      const dateStr = s.sale_date_str || s.sale_date || s.created_at?.split("T")[0];
      if (!dateStr) return false;
      const [y, m, d] = dateStr.split("-").map(Number);
      const saleDateObj = y && m && d ? new Date(y, m - 1, d) : new Date(dateStr);
      return !isNaN(saleDateObj.getTime()) && saleDateObj >= threeMonthsAgo;
    });

    return calculatePatientCumulativeSales(patients, recentSales);
  }, [patients, salesRecords, currentDate]);

  const totalSalesSum3Months = useMemo(
    () => customerSalesRanking3Months.reduce((sum, c) => sum + c.totalAmt, 0),
    [customerSalesRanking3Months]
  );

  // 제품별 판매/사입 기간 집계
  const productAnalysisData = useMemo(() => {
    const productsById = new Map<string, any>();
    const statsMap = new Map<string, ProductStatEntry>();
    const displayNameToKey = new Map<string, string>();

    const createEntry = (meta: ProductCatalogItem): ProductStatEntry => ({
      ...meta,
      salesQty: 0,
      salesAmt: 0,
      salesTxIds: new Set<string>(),
      salesLogs: [],
      purchaseQty: 0,
      purchaseAmt: 0,
      purchaseTxIds: new Set<string>(),
      purchaseLogs: [],
    });

    // 1. 등록된 products 기준 카탈로그 생성
    products.forEach(pr => {
      const pid = pr?.id !== undefined && pr?.id !== null ? String(pr.id) : "";
      const baseName = (pr?.name || "").trim();
      if (!pid || !baseName) return;
      productsById.set(pid, pr);

      if (Array.isArray(pr.options) && pr.options.length > 0) {
        pr.options.forEach((opt: any) => {
          const optName = (opt?.name || "").trim();
          const displayName = optName ? `${baseName} [${optName}]` : baseName;
          const key = `${pid}::${optName}`;
          if (!statsMap.has(key)) {
            statsMap.set(
              key,
              createEntry({
                key,
                displayName,
                baseName,
                optionName: optName,
                productId: pid,
              })
            );
          }
          displayNameToKey.set(displayName.toLowerCase(), key);
        });
      } else {
        const key = `${pid}::`;
        if (!statsMap.has(key)) {
          statsMap.set(
            key,
            createEntry({
              key,
              displayName: baseName,
              baseName,
              optionName: "",
              productId: pid,
            })
          );
        }
        displayNameToKey.set(baseName.toLowerCase(), key);
      }
    });

    const resolveEntry = (item: any): ProductStatEntry | null => {
      const rawName = (item?.name || "").trim();
      const optName = (item?.option_name || "").trim();
      if (!rawName) return null;

      const displayName =
        optName && !rawName.includes(`[${optName}]`) ? `${rawName} [${optName}]` : rawName;

      const origId = item?.original_product_id
        ? String(item.original_product_id)
        : item?.id && productsById.has(String(item.id))
        ? String(item.id)
        : "";

      if (origId) {
        const key = `${origId}::${optName}`;
        let entry = statsMap.get(key);
        if (!entry) {
          const strippedBase = optName
            ? rawName.replace(/\s*\[[^\]]*\]\s*$/, "").trim() || rawName
            : rawName;
          entry = createEntry({
            key,
            displayName,
            baseName: strippedBase,
            optionName: optName,
            productId: origId,
          });
          statsMap.set(key, entry);
        }
        if (!displayNameToKey.has(displayName.toLowerCase())) {
          displayNameToKey.set(displayName.toLowerCase(), key);
        }
        return entry;
      }

      const mappedKey = displayNameToKey.get(displayName.toLowerCase());
      if (mappedKey && statsMap.has(mappedKey)) {
        return statsMap.get(mappedKey)!;
      }

      const fallbackKey = `name::${displayName.toLowerCase()}`;
      let entry = statsMap.get(fallbackKey);
      if (!entry) {
        const strippedBase = optName
          ? rawName.replace(/\s*\[[^\]]*\]\s*$/, "").trim() || rawName
          : rawName;
        entry = createEntry({
          key: fallbackKey,
          displayName,
          baseName: strippedBase,
          optionName: optName,
          productId: null,
        });
        statsMap.set(fallbackKey, entry);
        displayNameToKey.set(displayName.toLowerCase(), fallbackKey);
      }
      return entry;
    };

    const isInDateRange = (dateStr: string) => {
      if (!productStartDate && !productEndDate) return true;
      const d = (dateStr || "").slice(0, 10);
      if (!d) return false;
      if (productStartDate && d < productStartDate) return false;
      if (productEndDate && d > productEndDate) return false;
      return true;
    };

    // 2. 판매 내역 기간 필터링 및 집계
    salesRecords.forEach((s, sIdx) => {
      const dateStr = (s.sale_date_str || s.sale_date || s.created_at || "").slice(0, 10);
      if (!isInDateRange(dateStr)) return;
      if (!Array.isArray(s.items)) return;

      const txId = s.id ? String(s.id) : `sale-${sIdx}`;
      s.items.forEach((item: any) => {
        const entry = resolveEntry(item);
        if (!entry) return;
        const qty = roundTo1(parseNumericValue(item.quantity));
        const unitPrice = parseNumericValue(item.price);
        const amount = Math.round(unitPrice * qty);

        entry.salesQty = roundTo1(entry.salesQty + qty);
        entry.salesAmt += amount;
        entry.salesTxIds.add(txId);
        entry.salesLogs.push({
          txId,
          date: dateStr,
          patientName: s.patient_name || "-",
          paymentMethod: s.payment_method || "",
          qty,
          unitPrice,
          amount,
          memo: s.memo || "",
        });
      });
    });

    // 3. 사입(매입) 내역 기간 필터링 및 집계
    purchaseRecords.forEach((p, pIdx) => {
      const dateStr = (p.purchase_date_str || p.purchase_date || p.created_at || "").slice(0, 10);
      if (!isInDateRange(dateStr)) return;
      if (!Array.isArray(p.items)) return;

      const txId = p.id ? String(p.id) : `purchase-${pIdx}`;
      p.items.forEach((item: any) => {
        const entry = resolveEntry(item);
        if (!entry) return;
        const qty = roundTo1(parseNumericValue(item.quantity));
        const unitPrice = getPurchaseUnitPrice(item);
        const amount = Math.round(unitPrice * qty);

        entry.purchaseQty = roundTo1(entry.purchaseQty + qty);
        entry.purchaseAmt += amount;
        entry.purchaseTxIds.add(txId);
        entry.purchaseLogs.push({
          txId,
          date: dateStr,
          manufacturer: p.manufacturer || item?.manufacturer || "-",
          qty,
          unitPrice,
          amount,
          memo: p.memo || "",
        });
      });
    });

    const allEntries = Array.from(statsMap.values()).map(entry => ({
      ...entry,
      salesLogs: [...entry.salesLogs].sort((a, b) => (b.date || "").localeCompare(a.date || "")),
      purchaseLogs: [...entry.purchaseLogs].sort((a, b) => (b.date || "").localeCompare(a.date || "")),
      netQty: roundTo1(entry.purchaseQty - entry.salesQty),
      netAmt: entry.salesAmt - entry.purchaseAmt,
      hasActivity: entry.salesQty > 0 || entry.purchaseQty > 0 || entry.salesAmt > 0 || entry.purchaseAmt > 0,
    }));

    return {
      allEntries,
      entryByKey: new Map(allEntries.map(e => [e.key, e])),
    };
  }, [products, salesRecords, purchaseRecords, productStartDate, productEndDate]);

  const selectedProductEntry = useMemo(
    () => (selectedProductKey ? productAnalysisData.entryByKey.get(selectedProductKey) || null : null),
    [selectedProductKey, productAnalysisData.entryByKey]
  );

  // 제품 검색 드롭다운 후보
  const productDropdownItems = useMemo(() => {
    const term = productSearch.trim().toLowerCase();
    const tokens = term ? term.split(/\s+/).filter(Boolean) : [];
    const list = productAnalysisData.allEntries.filter(e => {
      if (tokens.length === 0) return true;
      const lower = e.displayName.toLowerCase();
      return tokens.every(t => lower.includes(t));
    });

    return list.sort((a, b) => {
      if (a.hasActivity !== b.hasActivity) return a.hasActivity ? -1 : 1;
      if (b.salesQty !== a.salesQty) return b.salesQty - a.salesQty;
      if (b.purchaseQty !== a.purchaseQty) return b.purchaseQty - a.purchaseQty;
      return a.displayName.localeCompare(b.displayName, "ko");
    });
  }, [productAnalysisData.allEntries, productSearch]);

  // 전체 요약 테이블 목록 (검색어·거래유무·정렬 적용)
  const productTableRows = useMemo(() => {
    const term = productSearch.trim().toLowerCase();
    const tokens = term ? term.split(/\s+/).filter(Boolean) : [];

    const filtered = productAnalysisData.allEntries.filter(e => {
      if (tokens.length > 0) {
        const lower = e.displayName.toLowerCase();
        if (!tokens.every(t => lower.includes(t))) return false;
      } else if (onlyActiveProducts && !e.hasActivity) {
        return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (productSortBy === "name") {
        return a.displayName.localeCompare(b.displayName, "ko");
      }
      if (productSortBy === "purchaseQty") {
        if (b.purchaseQty !== a.purchaseQty) return b.purchaseQty - a.purchaseQty;
        if (b.purchaseAmt !== a.purchaseAmt) return b.purchaseAmt - a.purchaseAmt;
      } else if (productSortBy === "salesAmt") {
        if (b.salesAmt !== a.salesAmt) return b.salesAmt - a.salesAmt;
        if (b.salesQty !== a.salesQty) return b.salesQty - a.salesQty;
      } else if (productSortBy === "purchaseAmt") {
        if (b.purchaseAmt !== a.purchaseAmt) return b.purchaseAmt - a.purchaseAmt;
        if (b.purchaseQty !== a.purchaseQty) return b.purchaseQty - a.purchaseQty;
      } else {
        if (b.salesQty !== a.salesQty) return b.salesQty - a.salesQty;
        if (b.salesAmt !== a.salesAmt) return b.salesAmt - a.salesAmt;
      }
      return a.displayName.localeCompare(b.displayName, "ko");
    });
  }, [productAnalysisData.allEntries, productSearch, onlyActiveProducts, productSortBy]);

  const productTableTotals = useMemo(() => {
    let salesQty = 0;
    let salesAmt = 0;
    let purchaseQty = 0;
    let purchaseAmt = 0;
    let activeCount = 0;

    productTableRows.forEach(r => {
      salesQty = roundTo1(salesQty + r.salesQty);
      salesAmt += r.salesAmt;
      purchaseQty = roundTo1(purchaseQty + r.purchaseQty);
      purchaseAmt += r.purchaseAmt;
      if (r.hasActivity) activeCount += 1;
    });

    return {
      salesQty,
      salesAmt,
      purchaseQty,
      purchaseAmt,
      netQty: roundTo1(purchaseQty - salesQty),
      netAmt: salesAmt - purchaseAmt,
      activeCount,
    };
  }, [productTableRows]);

  const applyProductDatePreset = (preset: "thisMonth" | "lastMonth" | "3m" | "6m" | "1y" | "all") => {
    if (!currentDate) return;
    if (preset === "all") {
      setProductStartDate("");
      setProductEndDate("");
      return;
    }

    const y = currentDate.getFullYear();
    const m = currentDate.getMonth();
    const todayStr = formatLocalDate(currentDate);

    if (preset === "thisMonth") {
      setProductStartDate(formatLocalDate(new Date(y, m, 1)));
      setProductEndDate(todayStr);
    } else if (preset === "lastMonth") {
      const start = new Date(y, m - 1, 1);
      const end = new Date(y, m, 0);
      setProductStartDate(formatLocalDate(start));
      setProductEndDate(formatLocalDate(end));
    } else if (preset === "3m") {
      const start = new Date(currentDate);
      start.setMonth(start.getMonth() - 3);
      setProductStartDate(formatLocalDate(start));
      setProductEndDate(todayStr);
    } else if (preset === "6m") {
      const start = new Date(currentDate);
      start.setMonth(start.getMonth() - 6);
      setProductStartDate(formatLocalDate(start));
      setProductEndDate(todayStr);
    } else if (preset === "1y") {
      const start = new Date(currentDate);
      start.setFullYear(start.getFullYear() - 1);
      setProductStartDate(formatLocalDate(start));
      setProductEndDate(todayStr);
    }
  };

  const getProductDateLabel = () => {
    if (!productStartDate && !productEndDate) return "전체 기간";
    if (productStartDate && productEndDate) return `${productStartDate} ~ ${productEndDate}`;
    if (productStartDate) return `${productStartDate} ~`;
    return `~ ${productEndDate}`;
  };

  if (!currentDate) return <div className="p-8 text-center text-slate-400 text-xs">통계 로딩 중...</div>;

  const currentYear = currentDate.getFullYear();
  const currentMonth = currentDate.getMonth();

  // 선택 필터별 월 개수 산정 (3개월, 6개월, 1년)
  const monthCount = periodFilter === "3months" ? 3 : periodFilter === "1year" ? 12 : 6;

  // 월별 범주 목록 생성 (YYYY-MM)
  const monthlyBuckets: { yearMonth: string; label: string }[] = [];
  for (let i = monthCount - 1; i >= 0; i--) {
    const d = new Date(currentYear, currentMonth - i, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const label = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}`;
    monthlyBuckets.push({ yearMonth: ym, label });
  }

  // 이번 달 / 지난달 집계
  const thisYm = `${currentYear}-${String(currentMonth + 1).padStart(2, "0")}`;
  const lastMonthDate = new Date(currentYear, currentMonth - 1, 1);
  const lastYm = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, "0")}`;

  const currentConsultations = consultations.filter(c => c.consult_date_str?.startsWith(thisYm));
  const prevConsultations = consultations.filter(c => c.consult_date_str?.startsWith(lastYm));

  const currentPatients = patients.filter(p => p.created_at?.startsWith(thisYm));
  const prevPatients = patients.filter(p => p.created_at?.startsWith(lastYm));

  // 매출 및 판매 건수 집계
  const currentSalesRecords = salesRecords.filter(s => s.sale_date_str?.startsWith(thisYm));
  const prevSalesRecords = salesRecords.filter(s => s.sale_date_str?.startsWith(lastYm));

  const currentSales = currentSalesRecords.reduce((sum, s) => sum + (s.computed_amount ?? getSaleAmount(s)), 0);
  const prevSales = prevSalesRecords.reduce((sum, s) => sum + (s.computed_amount ?? getSaleAmount(s)), 0);

  const daysPassed = Math.max(1, currentDate.getDate());
  const dailyAverageSales = Math.round(currentSales / daysPassed);
  const lastMonthTotalDays = new Date(lastMonthDate.getFullYear(), lastMonthDate.getMonth() + 1, 0).getDate();
  const prevDailyAverageSales = Math.round(prevSales / lastMonthTotalDays);

  // 전월 대비 증감률 계산 공식
  const calcRateValue = (current: number, previous: number) => {
    if (previous === 0) return current > 0 ? 100 : 0;
    return ((current - previous) / previous) * 100;
  };

  const calcRateText = (current: number, previous: number) => {
    if (previous === 0) return current > 0 ? "+100%" : "0%";
    const rate = Math.round(((current - previous) / previous) * 100);
    return rate > 0 ? `+${rate}%` : `${rate}%`;
  };

  const getRateColor = (current: number, previous: number) => {
    if (previous === 0) return current > 0 ? "text-emerald-600 bg-emerald-50" : "text-slate-500 bg-slate-100";
    return current >= previous ? "text-emerald-600 bg-emerald-50" : "text-red-500 bg-red-50";
  };

  const salesRate = calcRateText(currentSales, prevSales);
  const consultRate = calcRateText(currentConsultations.length, prevConsultations.length);
  const salesCountRate = calcRateText(currentSalesRecords.length, prevSalesRecords.length);
  const patientRate = calcRateText(patients.length, patients.length - currentPatients.length);
  const newPatientRate = calcRateText(currentPatients.length, prevPatients.length);
  const dailyAvgRate = calcRateText(dailyAverageSales, prevDailyAverageSales);

  // 체질별 환자군 집계
  const constitutionCounts: Record<string, number> = {};
  patients.forEach(p => {
    let cType = p.constitution || p.sasang || p.body_type || p.type || p["체질"] || "";
    cType = cType.trim() !== "" ? cType : "미입력";
    constitutionCounts[cType] = (constitutionCounts[cType] || 0) + 1;
  });
  const totalPatientsCount = Math.max(1, patients.length);
  const constitutionArray = Object.entries(constitutionCounts).sort((a, b) => b[1] - a[1]);
  const donutColors = ["#14b8a6", "#f59e0b", "#3b82f6", "#8b5cf6", "#94a3b8", "#f43f5e", "#10b981"];

  // 결제수단별 비율 집계 (판매건수 기준 원형 차트 + 매출 비중 표기)
  const paymentMethodStats: Record<string, { count: number; amount: number }> = {};
  salesRecords.forEach(s => {
    const method = (s.payment_method || "기타").trim() || "기타";
    const amt = s.computed_amount ?? getSaleAmount(s);
    if (!paymentMethodStats[method]) paymentMethodStats[method] = { count: 0, amount: 0 };
    paymentMethodStats[method].count += 1;
    paymentMethodStats[method].amount += amt;
  });
  const totalSalesRecordsCount = Math.max(1, salesRecords.length);
  const paymentMethodArray = Object.entries(paymentMethodStats).sort((a, b) => b[1].count - a[1].count);
  const paymentColors = ["#528771", "#3b82f6", "#f59e0b", "#8b5cf6", "#ec4899", "#06b6d4", "#f97316", "#64748b", "#84cc16"];

  // 월별 차트 데이터 생성
  const monthlyChartData = monthlyBuckets.map(bucket => {
    const monthConsults = consultations.filter(c => c.consult_date_str?.startsWith(bucket.yearMonth));
    const monthSalesRecs = salesRecords.filter(s => s.sale_date_str?.startsWith(bucket.yearMonth));

    const sales = monthSalesRecs.reduce((sum, s) => sum + (s.computed_amount ?? getSaleAmount(s)), 0);
    const consultCount = monthConsults.length;

    const bDate = new Date(`${bucket.yearMonth}-01`);
    bDate.setMonth(bDate.getMonth() - 1);
    const prevBucketYm = `${bDate.getFullYear()}-${String(bDate.getMonth() + 1).padStart(2, "0")}`;

    const prevConsults = consultations.filter(c => c.consult_date_str?.startsWith(prevBucketYm));
    const prevSalesRecs = salesRecords.filter(s => s.sale_date_str?.startsWith(prevBucketYm));

    const prevSalesVal = prevSalesRecs.reduce((sum, s) => sum + (s.computed_amount ?? getSaleAmount(s)), 0);
    const prevConsultVal = prevConsults.length;

    const sRate = calcRateValue(sales, prevSalesVal);
    const consultRateVal = calcRateValue(consultCount, prevConsultVal);

    return {
      yearMonth: bucket.yearMonth,
      label: bucket.label,
      sales,
      consultCount,
      sRate,
      consultRateVal,
    };
  });

  // 막대 위 상시 노출용 간결 라벨 포맷터
  const formatCompactPointLabel = (val: number, type: "consult" | "sales") => {
    if (type === "consult") return `${val}건`;
    if (val === 0) return "0";
    if (val >= 10000) return `${Math.round(val / 10000).toLocaleString()}만`;
    return val.toLocaleString();
  };

  // 막대 및 점·선 SVG 차트 렌더링
  const renderSVGChart = (type: "consult" | "sales") => {
    const rawMax = Math.max(...monthlyChartData.map(d => (type === "consult" ? d.consultCount : d.sales)), 1);

    let displayMax = rawMax;
    let yTicks: number[] = [];

    if (type === "sales") {
      const step = 10000000;
      displayMax = Math.ceil(rawMax / step) * step;
      if (displayMax === 0) displayMax = step;

      for (let i = displayMax; i >= 0; i -= step) {
        yTicks.push(i);
      }
    } else {
      displayMax = Math.ceil(rawMax / 2) * 2;
      yTicks = [displayMax, displayMax / 2, 0];
    }

    const barColor = type === "consult" ? "#94a3b8" : "#e5e5e5";
    const barLabelColor = type === "consult" ? "#475569" : "#57534e";
    const lineColor = type === "consult" ? "#334155" : "#78350f";

    const points = monthlyChartData.map((d, i) => {
      const x = (i / Math.max(1, monthlyChartData.length - 1)) * 100;
      const rawRate = type === "consult" ? d.consultRateVal : d.sRate;
      const clampedRate = Math.max(-100, Math.min(100, rawRate));
      const y = 50 - clampedRate / 2;
      return { x, y, rawRate };
    });

    const linePathD = points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x}% ${p.y}%`).join(" ");

    return (
      <div className="relative w-full flex-1 min-h-0 mt-1.5 select-none">
        <div className="absolute left-0 top-4 bottom-6 w-11 z-0">
          {yTicks.map((val, i) => {
            const yPct = 100 - (val / displayMax) * 100;
            const text = type === "sales" ? (val === 0 ? "0" : `${val / 10000}만`) : val;
            return (
              <span
                key={`ytick-${i}`}
                className="absolute right-1 text-[10px] text-slate-400 font-semibold"
                style={{ top: `calc(${yPct}% - 7px)` }}
              >
                {text}
              </span>
            );
          })}
        </div>

        <div className="absolute right-0 top-4 bottom-6 flex flex-col justify-between text-[10px] text-slate-400 w-8 pl-1 z-0">
          <span>+100%</span>
          <span>0%</span>
          <span>-100%</span>
        </div>

        <div className="absolute left-12 right-10 top-4 bottom-6 border-b border-slate-200">
          <svg className="w-full h-full overflow-visible" preserveAspectRatio="none">
            {yTicks.map((val, i) => {
              if (val === 0) return null;
              const yPct = 100 - (val / displayMax) * 100;
              return (
                <line
                  key={`bgline-${i}`}
                  x1="0"
                  y1={`${yPct}%`}
                  x2="100%"
                  y2={`${yPct}%`}
                  stroke={yPct === 0 ? "#f1f5f9" : "#e2e8f0"}
                  strokeDasharray={yPct === 0 ? "0" : "4"}
                  strokeWidth={yPct === 0 ? "1" : "1.5"}
                />
              );
            })}

            {/* 막대 그래프 */}
            {monthlyChartData.map((d, i) => {
              const x = points[i].x;
              const val = type === "consult" ? d.consultCount : d.sales;
              const heightPct = (val / displayMax) * 100;
              const barWidth = 8;

              return (
                <g key={`bar-${i}`}>
                  {val > 0 && (
                    <rect
                      x={`calc(${x}% - ${barWidth / 2}%)`}
                      y={`${100 - heightPct}%`}
                      width={`${barWidth}%`}
                      height={`${heightPct}%`}
                      fill={barColor}
                      rx="3"
                      className="transition-all duration-300"
                    />
                  )}
                </g>
              );
            })}

            {/* 증감률 꺾은선 */}
            <path
              d={linePathD}
              fill="none"
              stroke={lineColor}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="transition-all duration-300"
            />

            {/* 증감률 꼭짓점 원 */}
            {points.map((p, i) => (
              <circle
                key={`circle-${i}`}
                cx={`${p.x}%`}
                cy={`${p.y}%`}
                r="4"
                fill="#ffffff"
                stroke={lineColor}
                strokeWidth="2.5"
                className="pointer-events-none"
              />
            ))}

            {/* 막대그래프 위 상시 수치 라벨 */}
            {monthlyChartData.map((d, i) => {
              const x = points[i].x;
              const val = type === "consult" ? d.consultCount : d.sales;
              const heightPct = (val / displayMax) * 100;
              const barTopY = 100 - heightPct;

              return (
                <text
                  key={`bar-label-${i}`}
                  x={`${x}%`}
                  y={`${barTopY}%`}
                  dy="-6"
                  fill={barLabelColor}
                  fontSize="10"
                  fontWeight="800"
                  textAnchor="middle"
                  style={{
                    paintOrder: "stroke",
                    stroke: "#ffffff",
                    strokeWidth: "3px",
                    strokeLinejoin: "round",
                  }}
                  className="pointer-events-none select-none"
                >
                  {formatCompactPointLabel(val, type)}
                </text>
              );
            })}

            {/* 호버 영역 및 상세 툴팁 */}
            {monthlyChartData.map((d, i) => {
              const { x, rawRate } = points[i];
              const val = type === "consult" ? d.consultCount : d.sales;
              const barWidth = 8;

              return (
                <g key={`hover-${i}`} className="group cursor-pointer">
                  <rect
                    x={`calc(${x}% - ${barWidth}%)`}
                    y="0"
                    width={`calc(${barWidth * 2}%)`}
                    height="100%"
                    fill="transparent"
                  />
                  <g className="opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                    <rect
                      x={`calc(${x}% - 52px)`}
                      y="calc(-26px)"
                      width="105"
                      height="24"
                      rx="4"
                      fill="#1e293b"
                    />
                    <text
                      x={`${x}%`}
                      y="-10"
                      fill="white"
                      fontSize="9"
                      fontWeight="bold"
                      textAnchor="middle"
                    >
                      {val.toLocaleString()}
                      {type === "consult" ? "건" : "원"} (
                      {rawRate > 0 ? `+${rawRate.toFixed(0)}%` : `${rawRate.toFixed(0)}%`})
                    </text>
                  </g>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="absolute left-12 right-10 bottom-0 h-5 flex justify-between items-end text-[10px] font-semibold text-slate-400">
          {monthlyChartData.map((d, idx) => (
            <span key={idx}>{d.label}</span>
          ))}
        </div>
      </div>
    );
  };

  const getFilterClass = (filterStr: string) => {
    return periodFilter === filterStr
      ? "bg-slate-700 text-white shadow-sm font-bold px-2.5 py-1 rounded-lg text-[11px] whitespace-nowrap"
      : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 font-semibold px-2.5 py-1 rounded-lg text-[11px] transition-all whitespace-nowrap";
  };

  const displayedRankingAll = showAllRankingAll
    ? customerSalesRankingAll
    : customerSalesRankingAll.slice(0, 10);
  const displayedRanking3M = showAllRanking3M
    ? customerSalesRanking3Months
    : customerSalesRanking3Months.slice(0, 10);

  return (
    <div className="w-full space-y-2.5 pb-4 max-w-[1400px] mx-auto bg-slate-50/50">
      {/* 상단 헤더: 기간 버튼(좌측 고정, 기본 탭 외 흐리게 비활성화) + 3개 탭(우측 고정) */}
      <div className="flex flex-wrap justify-between items-center bg-white px-4 py-2.5 rounded-2xl shadow-sm border border-slate-200 gap-2">
        <h1 className="text-base font-extrabold text-slate-900">📊 통계 및 성과 분석</h1>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`flex items-center gap-1 text-[11px] transition-opacity ${
              activeTab !== "overview" ? "opacity-35 pointer-events-none select-none" : ""
            }`}
            aria-disabled={activeTab !== "overview"}
          >
            <button
              type="button"
              disabled={activeTab !== "overview"}
              onClick={() => setPeriodFilter("3months")}
              className={getFilterClass("3months")}
            >
              최근 3개월
            </button>
            <button
              type="button"
              disabled={activeTab !== "overview"}
              onClick={() => setPeriodFilter("6months")}
              className={getFilterClass("6months")}
            >
              최근 6개월
            </button>
            <button
              type="button"
              disabled={activeTab !== "overview"}
              onClick={() => setPeriodFilter("1year")}
              className={getFilterClass("1year")}
            >
              최근 1년
            </button>
          </div>

          <div className="flex bg-slate-100 p-0.5 rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab("overview")}
              className={`px-3 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap ${
                activeTab === "overview"
                  ? "bg-white text-teal-900 shadow-sm"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              월별 성과 분석
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("ranking")}
              className={`px-3 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap ${
                activeTab === "ranking"
                  ? "bg-white text-teal-900 shadow-sm"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              고객별 판매 랭킹
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("product")}
              className={`px-3 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap ${
                activeTab === "product"
                  ? "bg-white text-teal-900 shadow-sm"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              제품 판매 분석
            </button>
          </div>
        </div>
      </div>

      {/* 탭 1: 월별 성과 분석 */}
      {activeTab === "overview" && (
        <>
          {/* 요약 카드 (6분할 · 전월 대비 배지 우측 상단 이동으로 2줄 압축) */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="bg-white px-3 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-center gap-1">
              <div className="flex items-center justify-between gap-1 min-w-0">
                <span className="text-[11px] font-bold text-slate-500 truncate">총 고객 수</span>
                <span
                  title="전월 대비 증감률"
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 whitespace-nowrap tabular-nums ${getRateColor(
                    patients.length,
                    patients.length - currentPatients.length
                  )}`}
                >
                  전월 {patientRate}
                </span>
              </div>
              <div className="text-lg font-extrabold text-slate-900 leading-tight truncate tabular-nums">
                {patients.length} <span className="text-[11px] font-bold text-slate-500">명</span>
              </div>
            </div>

            <div className="bg-white px-3 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-center gap-1">
              <div className="flex items-center justify-between gap-1 min-w-0">
                <span className="text-[11px] font-bold text-slate-500 truncate">이번 달 총 매출</span>
                <span
                  title="전월 대비 증감률"
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 whitespace-nowrap tabular-nums ${getRateColor(
                    currentSales,
                    prevSales
                  )}`}
                >
                  전월 {salesRate}
                </span>
              </div>
              <div
                className="text-lg font-extrabold text-slate-900 leading-tight truncate tabular-nums"
                title={`${currentSales.toLocaleString()}원`}
              >
                {currentSales.toLocaleString()} <span className="text-[11px] font-bold text-slate-500">원</span>
              </div>
            </div>

            <div className="bg-white px-3 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-center gap-1">
              <div className="flex items-center justify-between gap-1 min-w-0">
                <span className="text-[11px] font-bold text-slate-500 truncate">이번 달 일평균 매출</span>
                <span
                  title="전월 대비 증감률"
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 whitespace-nowrap tabular-nums ${getRateColor(
                    dailyAverageSales,
                    prevDailyAverageSales
                  )}`}
                >
                  전월 {dailyAvgRate}
                </span>
              </div>
              <div
                className="text-lg font-extrabold text-slate-900 leading-tight truncate tabular-nums"
                title={`${dailyAverageSales.toLocaleString()}원`}
              >
                {dailyAverageSales.toLocaleString()}{" "}
                <span className="text-[11px] font-bold text-slate-500">원</span>
              </div>
            </div>

            <div className="bg-white px-3 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-center gap-1">
              <div className="flex items-center justify-between gap-1 min-w-0">
                <span className="text-[11px] font-bold text-slate-500 truncate">이번 달 신규 환자</span>
                <span
                  title="전월 대비 증감률"
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 whitespace-nowrap tabular-nums ${getRateColor(
                    currentPatients.length,
                    prevPatients.length
                  )}`}
                >
                  전월 {newPatientRate}
                </span>
              </div>
              <div className="text-lg font-extrabold text-slate-900 leading-tight truncate tabular-nums">
                {currentPatients.length} <span className="text-[11px] font-bold text-slate-500">명</span>
              </div>
            </div>

            <div className="bg-white px-3 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-center gap-1">
              <div className="flex items-center justify-between gap-1 min-w-0">
                <span className="text-[11px] font-bold text-slate-500 truncate">이번 달 상담 건수</span>
                <span
                  title="전월 대비 증감률"
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 whitespace-nowrap tabular-nums ${getRateColor(
                    currentConsultations.length,
                    prevConsultations.length
                  )}`}
                >
                  전월 {consultRate}
                </span>
              </div>
              <div className="text-lg font-extrabold text-slate-900 leading-tight truncate tabular-nums">
                {currentConsultations.length}{" "}
                <span className="text-[11px] font-bold text-slate-500">건</span>
              </div>
            </div>

            <div className="bg-white px-3 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-center gap-1">
              <div className="flex items-center justify-between gap-1 min-w-0">
                <span className="text-[11px] font-bold text-slate-500 truncate">이번 달 판매 건수</span>
                <span
                  title="전월 대비 증감률"
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 whitespace-nowrap tabular-nums ${getRateColor(
                    currentSalesRecords.length,
                    prevSalesRecords.length
                  )}`}
                >
                  전월 {salesCountRate}
                </span>
              </div>
              <div className="text-lg font-extrabold text-slate-900 leading-tight truncate tabular-nums">
                {currentSalesRecords.length}{" "}
                <span className="text-[11px] font-bold text-slate-500">건</span>
              </div>
            </div>
          </div>

          {/* 추이 차트 영역 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 flex flex-col h-[285px]">
              <div className="flex justify-between items-center border-b border-slate-50 pb-2 shrink-0">
                <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-1.5">
                  <span className="text-slate-400">📝</span> 월별 상담 수 추이
                </h3>
                <div className="flex items-center gap-2.5 text-[10.5px] font-bold text-slate-400">
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 bg-[#94a3b8] rounded-sm"></span> 상담 건수(건)
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-3.5 h-0.5 bg-[#334155]"></span> 전월 대비 증감률(%)
                  </span>
                </div>
              </div>
              {renderSVGChart("consult")}
            </div>

            <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 flex flex-col h-[285px]">
              <div className="flex justify-between items-center border-b border-slate-50 pb-2 shrink-0">
                <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-1.5">
                  <span className="text-slate-400">💰</span> 월별 매출 추이
                </h3>
                <div className="flex items-center gap-2.5 text-[10.5px] font-bold text-slate-400">
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 bg-[#e5e5e5] rounded-sm"></span> 매출(원)
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-3.5 h-0.5 bg-[#78350f]"></span> 전월 대비 증감률(%)
                  </span>
                </div>
              </div>
              {renderSVGChart("sales")}
            </div>
          </div>

          {/* 하단 비율 및 표 영역 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            {/* 1. 체질 분포 도넛 차트 */}
            <div className="lg:col-span-4 bg-white p-4 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-between h-[290px]">
              <div className="flex justify-between items-center border-b border-slate-50 pb-2 mb-1.5 shrink-0">
                <h3 className="text-[13.5px] font-extrabold text-slate-800 flex items-center gap-1.5">
                  <span className="text-slate-400">🧬</span> 체질별 환자군 비율
                </h3>
              </div>

              <div className="flex-1 flex flex-row items-center px-1 gap-3 min-h-0">
                <div className="relative w-28 h-28 flex-shrink-0">
                  <svg viewBox="0 0 36 36" className="w-full h-full transform -rotate-90">
                    <path
                      className="text-slate-50"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="4.5"
                    />
                    {(() => {
                      let offset = 0;
                      return constitutionArray.map(([name, count], idx) => {
                        const percent = (count / totalPatientsCount) * 100;
                        if (percent === 0) return null;
                        const strokeDasharray = `${percent} ${100 - percent}`;
                        const strokeDashoffset = -offset;
                        offset += percent;
                        return (
                          <path
                            key={name}
                            d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                            fill="none"
                            stroke={donutColors[idx % donutColors.length]}
                            strokeWidth="4.5"
                            strokeDasharray={strokeDasharray}
                            strokeDashoffset={strokeDashoffset}
                            className="transition-all duration-700"
                          />
                        );
                      });
                    })()}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-[9px] text-slate-400 font-bold mb-0.5">총 고객수</span>
                    <span className="text-base font-extrabold text-slate-800">
                      {patients.length}
                      <span className="text-[10.5px] font-bold text-slate-500">명</span>
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 flex-1 max-h-[215px] overflow-y-auto pr-1 hide-scrollbar">
                  {constitutionArray.map(([name, count], idx) => {
                    const percent = Math.round((count / totalPatientsCount) * 100);
                    const color = donutColors[idx % donutColors.length];
                    return (
                      <div key={name} className="flex items-center justify-between text-[11px] leading-tight w-full">
                        <div className="flex items-center gap-1.5 truncate">
                          <span
                            className="w-2 h-2 rounded-full flex-shrink-0"
                            style={{ backgroundColor: color }}
                          ></span>
                          <span className="font-bold text-slate-700 truncate">{name}</span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0 tabular-nums">
                          <span className="font-extrabold text-slate-900 w-7 text-right">{percent}%</span>
                          <span className="font-bold text-slate-400 w-8 text-right">{count}명</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 2. 결제수단별 비율 도넛 차트 */}
            <div className="lg:col-span-4 bg-white p-4 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-between h-[290px]">
              <div className="flex justify-between items-center border-b border-slate-50 pb-2 mb-1.5 shrink-0">
                <h3 className="text-[13.5px] font-extrabold text-slate-800 flex items-center gap-1.5">
                  <span className="text-slate-400">💳</span> 결제수단별 비율
                </h3>
                <span className="text-[10.5px] font-bold text-slate-400">총 {salesRecords.length}건</span>
              </div>

              {paymentMethodArray.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs font-bold text-slate-400">
                  결제 내역이 없습니다.
                </div>
              ) : (
                <div className="flex-1 flex flex-row items-center px-1 gap-3 min-h-0">
                  <div className="relative w-28 h-28 flex-shrink-0">
                    <svg viewBox="0 0 36 36" className="w-full h-full transform -rotate-90">
                      <path
                        className="text-slate-50"
                        d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="4.5"
                      />
                      {(() => {
                        let offset = 0;
                        return paymentMethodArray.map(([method, stat], idx) => {
                          const percent = (stat.count / totalSalesRecordsCount) * 100;
                          if (percent === 0) return null;
                          const strokeDasharray = `${percent} ${100 - percent}`;
                          const strokeDashoffset = -offset;
                          offset += percent;
                          return (
                            <path
                              key={method}
                              d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                              fill="none"
                              stroke={paymentColors[idx % paymentColors.length]}
                              strokeWidth="4.5"
                              strokeDasharray={strokeDasharray}
                              strokeDashoffset={strokeDashoffset}
                              className="transition-all duration-700"
                            />
                          );
                        });
                      })()}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-1">
                      <span className="text-[9px] text-slate-400 font-bold mb-0.5">최다 결제</span>
                      <span className="text-xs font-extrabold text-slate-800 truncate max-w-[68px]">
                        {paymentMethodArray[0]?.[0] || "-"}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1 flex-1 max-h-[215px] overflow-y-auto pr-1 hide-scrollbar">
                    {paymentMethodArray.map(([method, stat], idx) => {
                      const percent = Math.round((stat.count / totalSalesRecordsCount) * 100);
                      const color = paymentColors[idx % paymentColors.length];
                      return (
                        <div
                          key={method}
                          title={`${method}: ${stat.count}건 (${stat.amount.toLocaleString()}원)`}
                          className="flex items-center justify-between text-[11px] leading-tight w-full"
                        >
                          <div className="flex items-center gap-1.5 truncate">
                            <span
                              className="w-2 h-2 rounded-full flex-shrink-0"
                              style={{ backgroundColor: color }}
                            ></span>
                            <span className="font-bold text-slate-700 truncate">{method}</span>
                          </div>
                          <div className="flex items-center gap-1.5 flex-shrink-0 tabular-nums">
                            <span className="font-extrabold text-slate-900 w-7 text-right">
                              {percent}%
                            </span>
                            <span className="font-bold text-slate-400 w-9 text-right">
                              {stat.count}건
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* 3. 월별 매출 현황 테이블 */}
            <div className="lg:col-span-4 bg-white p-4 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-between h-[290px]">
              <div className="flex justify-between items-center border-b border-slate-50 pb-2 mb-1.5 shrink-0">
                <h3 className="text-[13.5px] font-extrabold text-slate-800 flex items-center gap-1.5">
                  <span className="text-slate-400">📄</span> 월별 최근 매출 현황
                </h3>
                <Link
                  href="/consultations#history"
                  className="text-[10.5px] font-bold text-slate-400 hover:text-slate-800 transition"
                >
                  더보기 →
                </Link>
              </div>

              <div className="overflow-y-auto flex-1 flex items-start min-h-0 hide-scrollbar">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-100 sticky top-0">
                    <tr>
                      <th className="py-1.5 px-2 font-bold rounded-tl-lg whitespace-nowrap">년월</th>
                      <th className="py-1.5 px-2 font-bold whitespace-nowrap">월 매출액</th>
                      <th className="py-1.5 px-2 font-bold text-center whitespace-nowrap">상담</th>
                      <th className="py-1.5 px-2 font-bold text-right rounded-tr-lg whitespace-nowrap">
                        증감률
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {[...monthlyChartData].reverse().map((data, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/80 transition">
                        <td className="py-1.5 px-2 text-slate-500 font-bold whitespace-nowrap tabular-nums">
                          {data.label}
                        </td>
                        <td className="py-1.5 px-2 text-slate-900 font-extrabold whitespace-nowrap tabular-nums">
                          {data.sales.toLocaleString()}원
                        </td>
                        <td className="py-1.5 px-2 text-slate-500 font-bold text-center whitespace-nowrap tabular-nums">
                          {data.consultCount}건
                        </td>
                        <td className="py-1.5 px-2 text-slate-900 font-extrabold text-right whitespace-nowrap tabular-nums">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] ${
                              data.sRate > 0
                                ? "text-emerald-600 bg-emerald-50"
                                : "text-slate-500 bg-slate-100"
                            }`}
                          >
                            {data.sRate > 0 ? `+${data.sRate.toFixed(1)}%` : `${data.sRate.toFixed(1)}%`}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {/* 탭 2: 고객별 누적/3개월 판매 TOP 10 랭킹 */}
      {activeTab === "ranking" && (
        <div className="space-y-3">
          {/* 상단 요약 카드 */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="bg-white px-3.5 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-between gap-0.5">
              <span className="text-[11px] font-bold text-slate-500">전체 구매 고객 그룹</span>
              <div className="text-lg font-extrabold text-slate-900 leading-tight">
                {customerSalesRankingAll.length}{" "}
                <span className="text-[11px] font-bold text-slate-500">그룹</span>
              </div>
            </div>
            <div className="bg-white px-3.5 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-between gap-0.5">
              <span className="text-[11px] font-bold text-slate-500">전체 누적 판매 합계</span>
              <div className="text-lg font-extrabold text-[#528771] tabular-nums truncate leading-tight">
                {totalSalesSumAll.toLocaleString()}{" "}
                <span className="text-[11px] font-bold text-slate-500">원</span>
              </div>
            </div>
            <div className="bg-white px-3.5 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-between gap-0.5">
              <span className="text-[11px] font-bold text-slate-500">최근 3개월 구매 고객 그룹</span>
              <div className="text-lg font-extrabold text-slate-900 leading-tight">
                {customerSalesRanking3Months.length}{" "}
                <span className="text-[11px] font-bold text-slate-500">그룹</span>
              </div>
            </div>
            <div className="bg-white px-3.5 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col justify-between gap-0.5">
              <span className="text-[11px] font-bold text-slate-500">최근 3개월 판매 합계</span>
              <div className="text-lg font-extrabold text-amber-700 tabular-nums truncate leading-tight">
                {totalSalesSum3Months.toLocaleString()}{" "}
                <span className="text-[11px] font-bold text-slate-500">원</span>
              </div>
            </div>
          </div>

          {/* 랭킹 카드 2열 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
            {/* 전체 누적 판매 TOP 10 */}
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex flex-col space-y-2.5">
              <div className="flex flex-wrap justify-between items-center border-b border-slate-100 pb-2 gap-2">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <h2 className="text-sm font-extrabold text-slate-900">
                    🏆 전체 누적 판매 {showAllRankingAll ? "전체" : "TOP 10"}
                  </h2>
                  <p className="text-[10.5px] font-semibold text-slate-400">
                    총 {totalSalesSumAll.toLocaleString()}원 · {customerSalesRankingAll.length}그룹
                  </p>
                </div>
                {customerSalesRankingAll.length > 10 && (
                  <button
                    type="button"
                    onClick={() => setShowAllRankingAll(prev => !prev)}
                    className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold transition"
                  >
                    {showAllRankingAll ? "TOP 10만 보기" : `전체 보기 (${customerSalesRankingAll.length})`}
                  </button>
                )}
              </div>

              <div className="space-y-1.5 max-h-[calc(100vh-215px)] overflow-y-auto pr-1 hide-scrollbar">
                {displayedRankingAll.length === 0 ? (
                  <div className="py-10 text-center text-xs font-bold text-slate-400">
                    판매 데이터가 없습니다.
                  </div>
                ) : (
                  displayedRankingAll.map((c, idx) => {
                    const percent =
                      totalSalesSumAll > 0 ? Math.round((c.totalAmt / totalSalesSumAll) * 100) : 0;
                    const rankBadgeClass =
                      idx === 0
                        ? "bg-amber-100 text-amber-800 border-amber-200"
                        : idx === 1
                        ? "bg-slate-200 text-slate-700 border-slate-300"
                        : idx === 2
                        ? "bg-orange-100 text-orange-800 border-orange-200"
                        : "bg-slate-50 text-slate-500 border-slate-200";

                    return (
                      <div
                        key={c.key}
                        className="px-2.5 py-2 bg-slate-50 hover:bg-teal-50/60 rounded-xl border border-slate-100 transition flex flex-col gap-1.5"
                      >
                        <div className="flex justify-between items-center gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-5 h-5 rounded-md border text-[10px] font-black flex items-center justify-center flex-shrink-0 ${rankBadgeClass}`}
                            >
                              {idx + 1}
                            </span>
                            <div className="min-w-0 flex items-baseline gap-1.5">
                              <span
                                className="font-extrabold text-slate-900 text-xs truncate"
                                title={c.customId ? `${c.name} (${c.customId})` : c.name}
                              >
                                {c.name}
                              </span>
                              {c.customId && (
                                <span className="text-[10px] font-semibold text-slate-400 truncate">
                                  ({c.customId})
                                </span>
                              )}
                              <span className="text-[10px] font-bold text-slate-400 shrink-0">
                                {c.count}건 · {percent}%
                              </span>
                            </div>
                          </div>

                          <span className="font-black text-[#528771] text-xs tabular-nums whitespace-nowrap">
                            {c.totalAmt.toLocaleString()}원
                          </span>
                        </div>

                        <div className="w-full bg-slate-200/80 rounded-full h-1 overflow-hidden">
                          <div
                            className="bg-[#528771] h-full rounded-full transition-all duration-500"
                            style={{ width: `${Math.min(100, percent)}%` }}
                          ></div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 최근 3개월 누적 판매 TOP 10 */}
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex flex-col space-y-2.5">
              <div className="flex flex-wrap justify-between items-center border-b border-slate-100 pb-2 gap-2">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <h2 className="text-sm font-extrabold text-slate-900">
                    🔥 3개월 누적 판매 {showAllRanking3M ? "전체" : "TOP 10"}
                  </h2>
                  <p className="text-[10.5px] font-semibold text-slate-400">
                    총 {totalSalesSum3Months.toLocaleString()}원 · {customerSalesRanking3Months.length}그룹
                  </p>
                </div>
                {customerSalesRanking3Months.length > 10 && (
                  <button
                    type="button"
                    onClick={() => setShowAllRanking3M(prev => !prev)}
                    className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold transition"
                  >
                    {showAllRanking3M ? "TOP 10만 보기" : `전체 보기 (${customerSalesRanking3Months.length})`}
                  </button>
                )}
              </div>

              <div className="space-y-1.5 max-h-[calc(100vh-215px)] overflow-y-auto pr-1 hide-scrollbar">
                {displayedRanking3M.length === 0 ? (
                  <div className="py-10 text-center text-xs font-bold text-slate-400">
                    최근 3개월 판매 데이터가 없습니다.
                  </div>
                ) : (
                  displayedRanking3M.map((c, idx) => {
                    const percent =
                      totalSalesSum3Months > 0
                        ? Math.round((c.totalAmt / totalSalesSum3Months) * 100)
                        : 0;
                    const rankBadgeClass =
                      idx === 0
                        ? "bg-amber-100 text-amber-800 border-amber-200"
                        : idx === 1
                        ? "bg-slate-200 text-slate-700 border-slate-300"
                        : idx === 2
                        ? "bg-orange-100 text-orange-800 border-orange-200"
                        : "bg-slate-50 text-slate-500 border-slate-200";

                    return (
                      <div
                        key={c.key}
                        className="px-2.5 py-2 bg-slate-50 hover:bg-amber-50/60 rounded-xl border border-slate-100 transition flex flex-col gap-1.5"
                      >
                        <div className="flex justify-between items-center gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-5 h-5 rounded-md border text-[10px] font-black flex items-center justify-center flex-shrink-0 ${rankBadgeClass}`}
                            >
                              {idx + 1}
                            </span>
                            <div className="min-w-0 flex items-baseline gap-1.5">
                              <span
                                className="font-extrabold text-slate-900 text-xs truncate"
                                title={c.customId ? `${c.name} (${c.customId})` : c.name}
                              >
                                {c.name}
                              </span>
                              {c.customId && (
                                <span className="text-[10px] font-semibold text-slate-400 truncate">
                                  ({c.customId})
                                </span>
                              )}
                              <span className="text-[10px] font-bold text-slate-400 shrink-0">
                                {c.count}건 · {percent}%
                              </span>
                            </div>
                          </div>

                          <span className="font-black text-amber-700 text-xs tabular-nums whitespace-nowrap">
                            {c.totalAmt.toLocaleString()}원
                          </span>
                        </div>

                        <div className="w-full bg-slate-200/80 rounded-full h-1 overflow-hidden">
                          <div
                            className="bg-amber-600 h-full rounded-full transition-all duration-500"
                            style={{ width: `${Math.min(100, percent)}%` }}
                          ></div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 탭 3: 제품 판매·사입 분석 */}
      {activeTab === "product" && (
        <div className="space-y-2.5">
          {/* 필터 컨트롤 바: 기간 선택 + 제품 선택 */}
          <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200 flex flex-col lg:flex-row lg:items-end justify-between gap-3">
            {/* 기간 선택 */}
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-slate-700">조회 기간</span>
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    { key: "thisMonth" as const, label: "이번 달" },
                    { key: "lastMonth" as const, label: "지난달" },
                    { key: "3m" as const, label: "3개월" },
                    { key: "6m" as const, label: "6개월" },
                    { key: "1y" as const, label: "1년" },
                    { key: "all" as const, label: "전체" },
                  ].map(preset => (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => applyProductDatePreset(preset.key)}
                      className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-bold text-slate-600 transition whitespace-nowrap"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={productStartDate}
                  onChange={e => setProductStartDate(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#528771]"
                />
                <span className="text-xs font-bold text-slate-400">~</span>
                <input
                  type="date"
                  value={productEndDate}
                  onChange={e => setProductEndDate(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#528771]"
                />
              </div>
            </div>

            {/* 제품 검색 및 선택 */}
            <div ref={productDropdownRef} className="relative flex-1 lg:max-w-md flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-slate-700">제품 선택</span>
                {selectedProductEntry && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProductKey(null);
                      setProductSearch("");
                      setIsProductDropdownOpen(false);
                    }}
                    className="text-[10.5px] font-bold text-teal-700 hover:underline whitespace-nowrap"
                  >
                    전체 제품 표로 돌아가기
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  type="text"
                  placeholder="제품명·옵션 검색 (선택 시 상세 내역 표시)..."
                  value={productSearch}
                  onFocus={() => setIsProductDropdownOpen(true)}
                  onChange={e => {
                    setProductSearch(e.target.value);
                    if (selectedProductKey) setSelectedProductKey(null);
                    setIsProductDropdownOpen(true);
                  }}
                  onKeyDown={e => {
                    if (e.key === "Escape") setIsProductDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-1.5 pr-8 rounded-xl text-xs font-semibold border focus:outline-none focus:border-[#528771] transition ${
                    selectedProductEntry
                      ? "bg-teal-50/70 border-teal-400 text-teal-950 font-extrabold"
                      : "bg-slate-50 border-slate-200 text-slate-800"
                  }`}
                />
                {(productSearch || selectedProductKey) && (
                  <button
                    type="button"
                    onClick={() => {
                      setProductSearch("");
                      setSelectedProductKey(null);
                      setIsProductDropdownOpen(false);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                    title="선택 해제"
                  >
                    ✕
                  </button>
                )}

                {isProductDropdownOpen && (
                  <div className="absolute z-30 left-0 right-0 mt-1 max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl">
                    {productDropdownItems.length === 0 ? (
                      <div className="py-6 text-center text-xs font-bold text-slate-400">
                        일치하는 제품이 없습니다.
                      </div>
                    ) : (
                      productDropdownItems.map(item => (
                        <button
                          type="button"
                          key={item.key}
                          onClick={() => {
                            setSelectedProductKey(item.key);
                            setProductSearch(item.displayName);
                            setIsProductDropdownOpen(false);
                          }}
                          className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 border-b border-slate-100 last:border-none hover:bg-teal-50 transition ${
                            selectedProductKey === item.key ? "bg-teal-50/80" : ""
                          }`}
                        >
                          <span className="text-xs font-extrabold text-slate-900 truncate">
                            {item.displayName}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-bold tabular-nums">
                            <span
                              className={
                                item.salesQty > 0
                                  ? "text-[#528771] bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded"
                                  : "text-slate-400"
                              }
                            >
                              판 {roundTo1(item.salesQty)}
                            </span>
                            <span
                              className={
                                item.purchaseQty > 0
                                  ? "text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded"
                                  : "text-slate-400"
                              }
                            >
                              사 {roundTo1(item.purchaseQty)}
                            </span>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {selectedProductEntry ? (
            /* 특정 제품 선택 시: 판매·사입 개수 KPI + 좌/우 상세 내역 대조 */
            <div className="space-y-2.5">
              {/* 선택 제품 배너 */}
              <div className="bg-white px-4 py-2 rounded-2xl border border-teal-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-2 py-0.5 rounded-md bg-teal-100 text-teal-900 text-[10px] font-extrabold shrink-0">
                    선택 제품
                  </span>
                  <h2 className="text-sm font-extrabold text-slate-900 truncate">
                    {selectedProductEntry.displayName}
                  </h2>
                </div>
                <span className="text-[11px] font-bold text-slate-500 tabular-nums whitespace-nowrap">
                  {getProductDateLabel()}
                </span>
              </div>

              {/* 4개 핵심 수치 카드 */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="bg-white px-4 py-3 rounded-2xl shadow-sm border border-emerald-200/80 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-bold text-slate-500">기간 판매 수량</span>
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded tabular-nums">
                      {selectedProductEntry.salesTxIds.size}건
                    </span>
                  </div>
                  <div className="text-2xl font-black text-[#528771] leading-tight tabular-nums">
                    {roundTo1(selectedProductEntry.salesQty).toLocaleString()}
                    <span className="text-xs font-bold text-slate-500 ml-1">개</span>
                  </div>
                  <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                    매출액 {selectedProductEntry.salesAmt.toLocaleString()}원
                  </span>
                </div>

                <div className="bg-white px-4 py-3 rounded-2xl shadow-sm border border-blue-200/80 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-bold text-slate-500">기간 사입(구매) 수량</span>
                    <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded tabular-nums">
                      {selectedProductEntry.purchaseTxIds.size}건
                    </span>
                  </div>
                  <div className="text-2xl font-black text-blue-700 leading-tight tabular-nums">
                    {roundTo1(selectedProductEntry.purchaseQty).toLocaleString()}
                    <span className="text-xs font-bold text-slate-500 ml-1">개</span>
                  </div>
                  <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                    매입액 {selectedProductEntry.purchaseAmt.toLocaleString()}원
                  </span>
                </div>

                <div className="bg-white px-4 py-3 rounded-2xl shadow-sm border border-slate-200 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-bold text-slate-500">수량 증감 (사입 - 판매)</span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        selectedProductEntry.netQty > 0
                          ? "text-blue-700 bg-blue-50"
                          : selectedProductEntry.netQty < 0
                          ? "text-amber-700 bg-amber-50"
                          : "text-slate-500 bg-slate-100"
                      }`}
                    >
                      {selectedProductEntry.netQty > 0
                        ? "입고 우세"
                        : selectedProductEntry.netQty < 0
                        ? "판매 우세"
                        : "균형"}
                    </span>
                  </div>
                  <div
                    className={`text-2xl font-black leading-tight tabular-nums ${
                      selectedProductEntry.netQty > 0
                        ? "text-blue-700"
                        : selectedProductEntry.netQty < 0
                        ? "text-amber-700"
                        : "text-slate-800"
                    }`}
                  >
                    {selectedProductEntry.netQty > 0
                      ? `+${selectedProductEntry.netQty.toLocaleString()}`
                      : selectedProductEntry.netQty.toLocaleString()}
                    <span className="text-xs font-bold text-slate-500 ml-1">개</span>
                  </div>
                  <span className="text-[10.5px] font-semibold text-slate-400">
                    선택 기간 순 입출고 수량 차이
                  </span>
                </div>

                <div className="bg-white px-4 py-3 rounded-2xl shadow-sm border border-slate-200 flex flex-col gap-1">
                  <span className="text-[11px] font-bold text-slate-500">기간 금액 차액 (매출 - 매입)</span>
                  <div
                    className={`text-2xl font-black leading-tight tabular-nums truncate ${
                      selectedProductEntry.netAmt >= 0 ? "text-slate-900" : "text-rose-600"
                    }`}
                    title={`${selectedProductEntry.netAmt.toLocaleString()}원`}
                  >
                    {selectedProductEntry.netAmt > 0
                      ? `+${selectedProductEntry.netAmt.toLocaleString()}`
                      : selectedProductEntry.netAmt.toLocaleString()}
                    <span className="text-xs font-bold text-slate-500 ml-1">원</span>
                  </div>
                  <span className="text-[10.5px] font-semibold text-slate-400">
                    단순 기간 합계 기준 (재고 원가 미반영)
                  </span>
                </div>
              </div>

              {/* 좌/우 상세 내역 대조 */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {/* 판매 내역 */}
                <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex flex-col h-[calc(100vh-330px)] min-h-[300px]">
                  <div className="flex justify-between items-center border-b border-slate-100 pb-2 mb-2 shrink-0">
                    <h3 className="text-xs font-extrabold text-slate-900">
                      📤 판매 내역 ({selectedProductEntry.salesLogs.length}행)
                    </h3>
                    <span className="text-[11px] font-black text-[#528771] tabular-nums">
                      총 {roundTo1(selectedProductEntry.salesQty).toLocaleString()}개 ·{" "}
                      {selectedProductEntry.salesAmt.toLocaleString()}원
                    </span>
                  </div>

                  <div className="flex-1 overflow-y-auto min-h-0 hide-scrollbar">
                    {selectedProductEntry.salesLogs.length === 0 ? (
                      <div className="py-12 text-center text-xs font-bold text-slate-400">
                        해당 기간에 판매 내역이 없습니다.
                      </div>
                    ) : (
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-slate-50 text-slate-500 border-b border-slate-100 sticky top-0">
                          <tr>
                            <th className="py-1.5 px-2 font-bold whitespace-nowrap">일자</th>
                            <th className="py-1.5 px-2 font-bold whitespace-nowrap">고객</th>
                            <th className="py-1.5 px-2 font-bold text-right whitespace-nowrap">수량</th>
                            <th className="py-1.5 px-2 font-bold text-right whitespace-nowrap">단가</th>
                            <th className="py-1.5 px-2 font-bold text-right whitespace-nowrap">금액</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                          {selectedProductEntry.salesLogs.map((log, idx) => (
                            <tr key={`${log.txId}-${idx}`} className="hover:bg-slate-50/80">
                              <td className="py-1.5 px-2 font-bold text-slate-600 tabular-nums whitespace-nowrap">
                                {log.date}
                              </td>
                              <td className="py-1.5 px-2 font-bold text-slate-900 whitespace-nowrap">
                                {log.patientName}
                                {log.paymentMethod && (
                                  <span className="ml-1 text-[9.5px] font-semibold text-slate-400">
                                    ({log.paymentMethod})
                                  </span>
                                )}
                              </td>
                              <td className="py-1.5 px-2 font-extrabold text-[#528771] text-right tabular-nums whitespace-nowrap">
                                {log.qty}개
                              </td>
                              <td className="py-1.5 px-2 font-semibold text-slate-500 text-right tabular-nums whitespace-nowrap">
                                {log.unitPrice.toLocaleString()}
                              </td>
                              <td className="py-1.5 px-2 font-extrabold text-slate-900 text-right tabular-nums whitespace-nowrap">
                                {log.amount.toLocaleString()}원
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>

                {/* 사입(구매) 내역 */}
                <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex flex-col h-[calc(100vh-330px)] min-h-[300px]">
                  <div className="flex justify-between items-center border-b border-slate-100 pb-2 mb-2 shrink-0">
                    <h3 className="text-xs font-extrabold text-slate-900">
                      📥 사입(구매) 내역 ({selectedProductEntry.purchaseLogs.length}행)
                    </h3>
                    <span className="text-[11px] font-black text-blue-700 tabular-nums">
                      총 {roundTo1(selectedProductEntry.purchaseQty).toLocaleString()}개 ·{" "}
                      {selectedProductEntry.purchaseAmt.toLocaleString()}원
                    </span>
                  </div>

                  <div className="flex-1 overflow-y-auto min-h-0 hide-scrollbar">
                    {selectedProductEntry.purchaseLogs.length === 0 ? (
                      <div className="py-12 text-center text-xs font-bold text-slate-400">
                        해당 기간에 사입(구매) 내역이 없습니다.
                      </div>
                    ) : (
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-slate-50 text-slate-500 border-b border-slate-100 sticky top-0">
                          <tr>
                            <th className="py-1.5 px-2 font-bold whitespace-nowrap">일자</th>
                            <th className="py-1.5 px-2 font-bold whitespace-nowrap">제조사</th>
                            <th className="py-1.5 px-2 font-bold text-right whitespace-nowrap">수량</th>
                            <th className="py-1.5 px-2 font-bold text-right whitespace-nowrap">사입단가</th>
                            <th className="py-1.5 px-2 font-bold text-right whitespace-nowrap">금액</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                          {selectedProductEntry.purchaseLogs.map((log, idx) => (
                            <tr key={`${log.txId}-${idx}`} className="hover:bg-slate-50/80">
                              <td className="py-1.5 px-2 font-bold text-slate-600 tabular-nums whitespace-nowrap">
                                {log.date}
                              </td>
                              <td className="py-1.5 px-2 font-bold text-slate-900 truncate max-w-[140px]">
                                {log.manufacturer}
                              </td>
                              <td className="py-1.5 px-2 font-extrabold text-blue-700 text-right tabular-nums whitespace-nowrap">
                                {log.qty}개
                              </td>
                              <td className="py-1.5 px-2 font-semibold text-slate-500 text-right tabular-nums whitespace-nowrap">
                                {log.unitPrice.toLocaleString()}
                              </td>
                              <td className="py-1.5 px-2 font-extrabold text-slate-900 text-right tabular-nums whitespace-nowrap">
                                {log.amount.toLocaleString()}원
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* 제품 미선택 시: 기간 내 전체 제품 요약 테이블 */
            <div className="space-y-2.5">
              {/* 기간 전체 요약 카드 */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="bg-white px-3.5 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col gap-0.5">
                  <span className="text-[11px] font-bold text-slate-500">조회 대상 / 거래 제품</span>
                  <div className="text-lg font-extrabold text-slate-900 leading-tight tabular-nums">
                    {productTableTotals.activeCount}
                    <span className="text-[11px] font-bold text-slate-400 ml-1">
                      / {productTableRows.length}종
                    </span>
                  </div>
                </div>
                <div className="bg-white px-3.5 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col gap-0.5">
                  <span className="text-[11px] font-bold text-slate-500">기간 총 판매 수량</span>
                  <div className="text-lg font-extrabold text-[#528771] leading-tight tabular-nums">
                    {productTableTotals.salesQty.toLocaleString()}
                    <span className="text-[11px] font-bold text-slate-500 ml-0.5">개</span>
                    <span className="text-[10.5px] font-bold text-slate-400 ml-2">
                      ({productTableTotals.salesAmt.toLocaleString()}원)
                    </span>
                  </div>
                </div>
                <div className="bg-white px-3.5 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col gap-0.5">
                  <span className="text-[11px] font-bold text-slate-500">기간 총 사입 수량</span>
                  <div className="text-lg font-extrabold text-blue-700 leading-tight tabular-nums">
                    {productTableTotals.purchaseQty.toLocaleString()}
                    <span className="text-[11px] font-bold text-slate-500 ml-0.5">개</span>
                    <span className="text-[10.5px] font-bold text-slate-400 ml-2">
                      ({productTableTotals.purchaseAmt.toLocaleString()}원)
                    </span>
                  </div>
                </div>
                <div className="bg-white px-3.5 py-2.5 rounded-2xl shadow-sm border border-slate-100 flex flex-col gap-0.5">
                  <span className="text-[11px] font-bold text-slate-500">순 증감 (사입 - 판매)</span>
                  <div
                    className={`text-lg font-extrabold leading-tight tabular-nums ${
                      productTableTotals.netQty > 0
                        ? "text-blue-700"
                        : productTableTotals.netQty < 0
                        ? "text-amber-700"
                        : "text-slate-900"
                    }`}
                  >
                    {productTableTotals.netQty > 0
                      ? `+${productTableTotals.netQty.toLocaleString()}`
                      : productTableTotals.netQty.toLocaleString()}
                    <span className="text-[11px] font-bold text-slate-500 ml-0.5">개</span>
                  </div>
                </div>
              </div>

              {/* 전체 제품 요약표 */}
              <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex flex-col h-[calc(100vh-285px)] min-h-[340px]">
                <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2.5 mb-2 shrink-0">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <h2 className="text-sm font-extrabold text-slate-900">
                      📦 제품별 판매·사입 현황
                    </h2>
                    <span className="text-[10.5px] font-semibold text-slate-400 tabular-nums">
                      {getProductDateLabel()} · 행 클릭 시 상세 내역 보기
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={onlyActiveProducts}
                        onChange={e => setOnlyActiveProducts(e.target.checked)}
                        className="accent-[#528771] rounded"
                      />
                      거래 있는 제품만
                    </label>
                    <div className="flex bg-slate-100 p-0.5 rounded-lg text-[10.5px] font-bold">
                      {[
                        { key: "salesQty" as const, label: "판매수량" },
                        { key: "purchaseQty" as const, label: "사입수량" },
                        { key: "salesAmt" as const, label: "매출액" },
                        { key: "purchaseAmt" as const, label: "매입액" },
                        { key: "name" as const, label: "이름순" },
                      ].map(opt => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setProductSortBy(opt.key)}
                          className={`px-2 py-0.5 rounded-md transition whitespace-nowrap ${
                            productSortBy === opt.key
                              ? "bg-white text-teal-900 shadow-xs"
                              : "text-slate-500 hover:text-slate-700"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex-1 overflow-auto min-h-0 hide-scrollbar">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 sticky top-0 z-10">
                      <tr>
                        <th className="py-2 px-3 font-bold whitespace-nowrap">제품명 (옵션)</th>
                        <th className="py-2 px-3 font-bold text-right whitespace-nowrap">판매 수량</th>
                        <th className="py-2 px-3 font-bold text-right whitespace-nowrap">매출액</th>
                        <th className="py-2 px-3 font-bold text-right whitespace-nowrap">사입 수량</th>
                        <th className="py-2 px-3 font-bold text-right whitespace-nowrap">매입액</th>
                        <th className="py-2 px-3 font-bold text-right whitespace-nowrap">증감 (사입-판매)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {productTableRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-14 text-center text-slate-400 font-bold text-xs">
                            선택한 조건에 해당하는 제품 거래 내역이 없습니다.
                          </td>
                        </tr>
                      ) : (
                        productTableRows.map(row => (
                          <tr
                            key={row.key}
                            onClick={() => {
                              setSelectedProductKey(row.key);
                              setProductSearch(row.displayName);
                              setIsProductDropdownOpen(false);
                            }}
                            className="hover:bg-teal-50/50 cursor-pointer transition-colors"
                          >
                            <td className="py-2 px-3 font-extrabold text-slate-900">
                              {row.displayName}
                            </td>
                            <td
                              className={`py-2 px-3 text-right tabular-nums whitespace-nowrap ${
                                row.salesQty > 0
                                  ? "font-black text-[#528771]"
                                  : "font-semibold text-slate-300"
                              }`}
                            >
                              {roundTo1(row.salesQty).toLocaleString()}개
                            </td>
                            <td
                              className={`py-2 px-3 text-right tabular-nums whitespace-nowrap ${
                                row.salesAmt > 0
                                  ? "font-bold text-slate-700"
                                  : "font-semibold text-slate-300"
                              }`}
                            >
                              {row.salesAmt.toLocaleString()}원
                            </td>
                            <td
                              className={`py-2 px-3 text-right tabular-nums whitespace-nowrap ${
                                row.purchaseQty > 0
                                  ? "font-black text-blue-700"
                                  : "font-semibold text-slate-300"
                              }`}
                            >
                              {roundTo1(row.purchaseQty).toLocaleString()}개
                            </td>
                            <td
                              className={`py-2 px-3 text-right tabular-nums whitespace-nowrap ${
                                row.purchaseAmt > 0
                                  ? "font-bold text-slate-700"
                                  : "font-semibold text-slate-300"
                              }`}
                            >
                              {row.purchaseAmt.toLocaleString()}원
                            </td>
                            <td
                              className={`py-2 px-3 text-right font-extrabold tabular-nums whitespace-nowrap ${
                                row.netQty > 0
                                  ? "text-blue-700"
                                  : row.netQty < 0
                                  ? "text-amber-700"
                                  : "text-slate-400"
                              }`}
                            >
                              {row.netQty > 0
                                ? `+${row.netQty.toLocaleString()}개`
                                : `${row.netQty.toLocaleString()}개`}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {productTableRows.length > 0 && (
                      <tfoot className="bg-slate-50 border-t-2 border-slate-200 sticky bottom-0">
                        <tr className="font-black text-slate-900 tabular-nums">
                          <td className="py-2 px-3">합계 ({productTableRows.length}종)</td>
                          <td className="py-2 px-3 text-right text-[#528771] whitespace-nowrap">
                            {productTableTotals.salesQty.toLocaleString()}개
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            {productTableTotals.salesAmt.toLocaleString()}원
                          </td>
                          <td className="py-2 px-3 text-right text-blue-700 whitespace-nowrap">
                            {productTableTotals.purchaseQty.toLocaleString()}개
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            {productTableTotals.purchaseAmt.toLocaleString()}원
                          </td>
                          <td
                            className={`py-2 px-3 text-right whitespace-nowrap ${
                              productTableTotals.netQty > 0
                                ? "text-blue-700"
                                : productTableTotals.netQty < 0
                                ? "text-amber-700"
                                : "text-slate-600"
                            }`}
                          >
                            {productTableTotals.netQty > 0
                              ? `+${productTableTotals.netQty.toLocaleString()}개`
                              : `${productTableTotals.netQty.toLocaleString()}개`}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}