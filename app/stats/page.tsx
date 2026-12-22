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
      ? "bg-slate-700 text-white shadow-sm font-bold px-2.5 py-1 rounded-lg text-[11px]"
      : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 font-semibold px-2.5 py-1 rounded-lg text-[11px] transition-all";
  };

  const displayedRankingAll = showAllRankingAll
    ? customerSalesRankingAll
    : customerSalesRankingAll.slice(0, 10);
  const displayedRanking3M = showAllRanking3M
    ? customerSalesRanking3Months
    : customerSalesRanking3Months.slice(0, 10);

  return (
    <div className="w-full space-y-2.5 pb-4 max-w-[1400px] mx-auto bg-slate-50/50">
      {/* 상단 헤더 & 탭 전환 (부제목 삭제 및 여백 축소) */}
      <div className="flex flex-wrap justify-between items-center bg-white px-4 py-2.5 rounded-2xl shadow-sm border border-slate-200 gap-2">
        <h1 className="text-base font-extrabold text-slate-900">📊 통계 및 성과 분석</h1>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-slate-100 p-0.5 rounded-xl">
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
          </div>

          {activeTab === "overview" && (
            <div className="flex items-center gap-1 text-[11px]">
              <button onClick={() => setPeriodFilter("3months")} className={getFilterClass("3months")}>
                최근 3개월
              </button>
              <button onClick={() => setPeriodFilter("6months")} className={getFilterClass("6months")}>
                최근 6개월
              </button>
              <button onClick={() => setPeriodFilter("1year")} className={getFilterClass("1year")}>
                최근 1년
              </button>
            </div>
          )}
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

          {/* 추이 차트 영역 (높이 340px -> 285px 압축) */}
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

          {/* 하단 비율 및 표 영역 (높이 340px -> 290px 압축, 내부 스크롤 최소화) */}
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
    </div>
  );
}