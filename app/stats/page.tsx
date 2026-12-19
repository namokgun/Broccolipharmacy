"use client";

import { useState, useEffect, useMemo } from "react";
import { supabase } from "@/app/lib/supabase";
import Link from "next/link";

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
  const [currentDate, setCurrentDate] = useState<Date | null>(null);

  const [activeTab, setActiveTab] = useState<"overview" | "ranking">("overview");
  const [periodFilter, setPeriodFilter] = useState("6months");
  const [showAllRankingAll, setShowAllRankingAll] = useState(false);
  const [showAllRanking3M, setShowAllRanking3M] = useState(false);

  useEffect(() => {
    setCurrentDate(new Date());
    fetchData();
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
    if (previous === 0) return current > 0 ? "text-emerald-500 bg-emerald-50" : "text-slate-500 bg-slate-100";
    return current >= previous ? "text-emerald-500 bg-emerald-50" : "text-red-500 bg-red-50";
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