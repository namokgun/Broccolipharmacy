"use client";

import { useState, useEffect, useMemo } from "react";
import { supabase } from "@/app/lib/supabase";

const PAYMENT_METHODS = ["카드", "링크", "홈피", "매장", "현영", "사업자", "입금", "지역상품", "기타"];

const roundTo1 = (num: number) => Math.round(num * 10) / 10;

const sanitizeDecimalInput = (raw: string): string | null => {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const parts = cleaned.split(".");
  if (parts.length > 2) return null;
  if (parts[1] !== undefined && parts[1].length > 1) return null;
  return cleaned;
};

export default function SalesPage() {
  const [sales, setSales] = useState<any[]>([]);
  const [patients, setPatients] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);

  // 탭 및 팝업 모달 상태 관리
  const [activeTab, setActiveTab] = useState<"register" | "history">("register");
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingSaleId, setEditingSaleId] = useState<string | null>(null);

  // 전체 내역 정렬 및 검색 상태
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [historySearch, setHistorySearch] = useState("");

  // 인기 제품 상세(전체) 펼쳐 보기 상태
  const [showAllTopProducts, setShowAllTopProducts] = useState(false);
  const [productRankSearch, setProductRankSearch] = useState("");
  const [productSortBy, setProductSortBy] = useState<"amt" | "qty">("amt");

  // 등록 폼 상태
  const [saleDate, setSaleDate] = useState("");
  const [feedbackDay, setFeedbackDay] = useState("");
  const [currentMonth, setCurrentMonth] = useState("");
  const [paymentMethod, setPaymentMethod] = useState(PAYMENT_METHODS[0]);
  const [selectedPatient, setSelectedPatient] = useState<any | null>(null);
  const [includeFamilyInHistory, setIncludeFamilyInHistory] = useState(false);
  const [patientSearch, setPatientSearch] = useState("");
  const [selectedProducts, setSelectedProducts] = useState<any[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [memo, setMemo] = useState("");

  // 수정 모달 폼 상태
  const [editSaleDate, setEditSaleDate] = useState("");
  const [editFeedbackDay, setEditFeedbackDay] = useState("");
  const [editPaymentMethod, setEditPaymentMethod] = useState(PAYMENT_METHODS[0]);
  const [editSelectedPatient, setEditSelectedPatient] = useState<any | null>(null);
  const [editPatientSearch, setEditPatientSearch] = useState("");
  const [editSelectedProducts, setEditSelectedProducts] = useState<any[]>([]);
  const [editProductSearch, setEditProductSearch] = useState("");
  const [editMemo, setEditMemo] = useState("");

  useEffect(() => {
    const now = new Date();
    setSaleDate(now.toISOString().split("T")[0]);
    setCurrentMonth(now.toISOString().slice(0, 7));
    fetchData();
  }, []);

  const fetchData = async () => {
    const { data: sData } = await supabase.from("sales").select("*").order("sale_date", { ascending: false });
    if (sData) setSales(sData);
    const { data: pData } = await supabase.from("patients").select("*");
    if (pData) setPatients(pData);
    const { data: prData } = await supabase.from("products").select("*");
    if (prData) setProducts(prData);
  };

  const resetForm = () => {
    setSaleDate(new Date().toISOString().split("T")[0]);
    setFeedbackDay("");
    setPaymentMethod(PAYMENT_METHODS[0]);
    setSelectedPatient(null);
    setIncludeFamilyInHistory(false);
    setSelectedProducts([]);
    setMemo("");
    setPatientSearch("");
    setProductSearch("");
  };

  const getCustomerDisplayInfo = (p: any) => {
    if (p.custom_id) return p.custom_id;
    if (p.phone) return p.phone;
    return "번호 없음";
  };

  const handleOpenEditModal = (sale: any) => {
    setEditingSaleId(sale.id);
    setEditSaleDate(sale.sale_date || new Date().toISOString().split("T")[0]);
    setEditFeedbackDay(sale.feedback_day ? sale.feedback_day.toString() : "");
    setEditPaymentMethod(sale.payment_method);

    const pt = patients.find(p => p.id === sale.patient_id);
    setEditSelectedPatient(pt || { id: sale.patient_id, name: sale.patient_name });

    const itemsWithUniqueId = (sale.items || []).map((i: any) => {
      const qty = roundTo1(Number(i.quantity) || 1);
      return {
        ...i,
        uniqueId: i.uniqueId || (i.option_name ? `${i.original_product_id || i.id}-${i.option_name}` : i.id),
        quantity: qty,
        rawQty: String(qty),
      };
    });
    setEditSelectedProducts(itemsWithUniqueId);

    setEditMemo(sale.memo || "");
    setEditPatientSearch("");
    setEditProductSearch("");
    setIsEditModalOpen(true);
  };

  const handleDelete = async (id: string) => {
    if (!confirm("정말 이 판매 내역을 삭제하시겠습니까?")) return;
    const { error } = await supabase.from("sales").delete().eq("id", id);
    if (error) alert("삭제 실패: " + error.message);
    else {
      alert("삭제되었습니다.");
      fetchData();
    }
  };

  // 옵션 지원 제품 추가 로직
  const handleAddProduct = (product: any, option: any = null) => {
    const uniqueId = option ? `${product.id}-${option.name}` : product.id;
    const displayName = option ? `${product.name} [${option.name}]` : product.name;
    const price = option ? option.price : product.price;

    setSelectedProducts(prev => {
      const existing = prev.find(p => p.uniqueId === uniqueId);
      if (existing) {
        const nextQty = roundTo1((Number(existing.quantity) || 0) + 1);
        return prev.map(p =>
          p.uniqueId === uniqueId ? { ...p, quantity: nextQty, rawQty: String(nextQty) } : p
        );
      }
      return [
        ...prev,
        {
          ...product,
          uniqueId,
          name: displayName,
          price,
          quantity: 1,
          rawQty: "1",
          original_product_id: product.id,
          option_name: option?.name,
        },
      ];
    });
    setProductSearch("");
  };

  const handleQuantity = (uniqueId: string, d: number) => {
    setSelectedProducts(prev =>
      prev.map(p => {
        if (p.uniqueId !== uniqueId) return p;
        const nextQty = Math.max(0.1, roundTo1((Number(p.quantity) || 0) + d));
        return { ...p, quantity: nextQty, rawQty: String(nextQty) };
      })
    );
  };

  const handleManualQuantity = (uniqueId: string, rawVal: string, isEdit: boolean) => {
    const sanitized = sanitizeDecimalInput(rawVal);
    if (sanitized === null) return;
    const parsed = parseFloat(sanitized);
    const nextQty = sanitized === "" || isNaN(parsed) ? 0 : roundTo1(parsed);

    const updater = (prev: any[]) =>
      prev.map(p => (p.uniqueId === uniqueId ? { ...p, quantity: nextQty, rawQty: sanitized } : p));

    if (isEdit) setEditSelectedProducts(updater);
    else setSelectedProducts(updater);
  };

  const handleQuantityBlur = (uniqueId: string, isEdit: boolean) => {
    const updater = (prev: any[]) =>
      prev.map(p => {
        if (p.uniqueId !== uniqueId) return p;
        const parsed = parseFloat(String(p.rawQty ?? p.quantity ?? ""));
        const validQty = isNaN(parsed) || parsed <= 0 ? 1 : roundTo1(parsed);
        return { ...p, quantity: validQty, rawQty: String(validQty) };
      });

    if (isEdit) setEditSelectedProducts(updater);
    else setSelectedProducts(updater);
  };

  const totalAmount = selectedProducts.reduce(
    (sum, p) => sum + Math.round((Number(p.price) || 0) * (Number(p.quantity) || 0)),
    0
  );

  const handleEditAddProduct = (product: any, option: any = null) => {
    const uniqueId = option ? `${product.id}-${option.name}` : product.id;
    const displayName = option ? `${product.name} [${option.name}]` : product.name;
    const price = option ? option.price : product.price;

    setEditSelectedProducts(prev => {
      const existing = prev.find(p => p.uniqueId === uniqueId);
      if (existing) {
        const nextQty = roundTo1((Number(existing.quantity) || 0) + 1);
        return prev.map(p =>
          p.uniqueId === uniqueId ? { ...p, quantity: nextQty, rawQty: String(nextQty) } : p
        );
      }
      return [
        ...prev,
        {
          ...product,
          uniqueId,
          name: displayName,
          price,
          quantity: 1,
          rawQty: "1",
          original_product_id: product.id,
          option_name: option?.name,
        },
      ];
    });
    setEditProductSearch("");
  };

  const handleEditQuantity = (uniqueId: string, d: number) => {
    setEditSelectedProducts(prev =>
      prev.map(p => {
        if (p.uniqueId !== uniqueId) return p;
        const nextQty = Math.max(0.1, roundTo1((Number(p.quantity) || 0) + d));
        return { ...p, quantity: nextQty, rawQty: String(nextQty) };
      })
    );
  };

  const editTotalAmount = editSelectedProducts.reduce(
    (sum, p) => sum + Math.round((Number(p.price) || 0) * (Number(p.quantity) || 0)),
    0
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saleDate) return alert("판매일자를 입력해주세요.");
    if (!selectedPatient) return alert("고객을 선택해주세요.");
    if (selectedProducts.length === 0) return alert("판매할 제품을 선택해주세요.");

    const sanitizedItems = selectedProducts.map(({ rawQty, ...rest }) => ({
      ...rest,
      quantity: roundTo1(Number(rest.quantity) || 0),
    }));

    if (sanitizedItems.some(i => i.quantity <= 0)) {
      return alert("수량은 0.1 이상으로 입력해주세요.");
    }

    const finalTotalAmount = sanitizedItems.reduce(
      (sum, p) => sum + Math.round((Number(p.price) || 0) * p.quantity),
      0
    );

    let feedback_date = null;
    if (feedbackDay && !isNaN(Number(feedbackDay))) {
      const fd = new Date(saleDate);
      fd.setDate(fd.getDate() + Number(feedbackDay));
      feedback_date = fd.toISOString().split("T")[0];
    }

    const { data: { user } } = await supabase.auth.getUser();

    const payload = {
      patient_id: selectedPatient.id,
      patient_name: selectedPatient.name,
      payment_method: paymentMethod,
      items: sanitizedItems,
      total_amount: finalTotalAmount,
      memo,
      user_id: user?.id,
      sale_date: saleDate,
      feedback_day: feedbackDay ? Number(feedbackDay) : null,
      feedback_date: feedback_date,
    };

    const { error } = await supabase.from("sales").insert([payload]);
    if (error) alert("등록 실패: " + error.message);
    else {
      alert("등록되었습니다.");
      resetForm();
      fetchData();
    }
  };

  const handleUpdateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editSaleDate) return alert("판매일자를 입력해주세요.");
    if (!editSelectedPatient) return alert("고객을 선택해주세요.");
    if (editSelectedProducts.length === 0) return alert("판매할 제품을 선택해주세요.");

    const sanitizedItems = editSelectedProducts.map(({ rawQty, ...rest }) => ({
      ...rest,
      quantity: roundTo1(Number(rest.quantity) || 0),
    }));

    if (sanitizedItems.some(i => i.quantity <= 0)) {
      return alert("수량은 0.1 이상으로 입력해주세요.");
    }

    const finalEditTotalAmount = sanitizedItems.reduce(
      (sum, p) => sum + Math.round((Number(p.price) || 0) * p.quantity),
      0
    );

    let feedback_date = null;
    if (editFeedbackDay && !isNaN(Number(editFeedbackDay))) {
      const fd = new Date(editSaleDate);
      fd.setDate(fd.getDate() + Number(editFeedbackDay));
      feedback_date = fd.toISOString().split("T")[0];
    }

    const payload = {
      patient_id: editSelectedPatient.id,
      patient_name: editSelectedPatient.name,
      payment_method: editPaymentMethod,
      items: sanitizedItems,
      total_amount: finalEditTotalAmount,
      memo: editMemo,
      sale_date: editSaleDate,
      feedback_day: editFeedbackDay ? Number(editFeedbackDay) : null,
      feedback_date: feedback_date,
    };

    const { error } = await supabase.from("sales").update(payload).eq("id", editingSaleId);
    if (error) alert("수정 실패: " + error.message);
    else {
      alert("수정되었습니다.");
      setIsEditModalOpen(false);
      fetchData();
    }
  };

  const thisMonthSales = sales.filter(s => currentMonth && s.sale_date?.startsWith(currentMonth));
  const totalCount = thisMonthSales.length;
  const totalSum = thisMonthSales.reduce((sum, s) => sum + (s.total_amount || 0), 0);
  const avgPrice = totalCount > 0 ? Math.round(totalSum / totalCount) : 0;

  // 전체 제품 판매 집계 (판매 내역 + 미판매 등록 제품/옵션 모두 포함)
  const productRankData = useMemo(() => {
    const stats = new Map<string, { name: string; qty: number; amt: number }>();

    // 1. 실제 판매 내역 집계
    sales.forEach(s => {
      s.items?.forEach((item: any) => {
        const rawName = (item.name || "").trim();
        if (!rawName) return;
        const current = stats.get(rawName) || { name: rawName, qty: 0, amt: 0 };
        const qty = Number(item.quantity) || 0;
        const price = Number(item.price) || 0;
        current.qty = roundTo1(current.qty + qty);
        current.amt += Math.round(price * qty);
        stats.set(rawName, current);
      });
    });

    // 2. 제품 목록(products)에 있으나 아직 판매되지 않은(0개) 상품·옵션 추가
    products.forEach(pr => {
      const baseName = (pr.name || "").trim();
      if (!baseName) return;
      if (Array.isArray(pr.options) && pr.options.length > 0) {
        pr.options.forEach((opt: any) => {
          const optName = (opt?.name || "").trim();
          const displayName = optName ? `${baseName} [${optName}]` : baseName;
          if (!stats.has(displayName)) {
            stats.set(displayName, { name: displayName, qty: 0, amt: 0 });
          }
        });
      } else {
        if (!stats.has(baseName)) {
          stats.set(baseName, { name: baseName, qty: 0, amt: 0 });
        }
      }
    });

    const allItems = Array.from(stats.values());
    const totalAmt = allItems.reduce((sum, p) => sum + p.amt, 0);
    const totalQty = roundTo1(allItems.reduce((sum, p) => sum + p.qty, 0));

    const sorted = [...allItems].sort((a, b) => {
      const aHasSales = a.qty > 0 || a.amt > 0;
      const bHasSales = b.qty > 0 || b.amt > 0;
      if (aHasSales !== bHasSales) return aHasSales ? -1 : 1;

      if (productSortBy === "qty") {
        if (b.qty !== a.qty) return b.qty - a.qty;
        if (b.amt !== a.amt) return b.amt - a.amt;
      } else {
        if (b.amt !== a.amt) return b.amt - a.amt;
        if (b.qty !== a.qty) return b.qty - a.qty;
      }
      return a.name.localeCompare(b.name, "ko");
    });

    let currentRank = 0;
    const ranked = sorted.map(item => {
      const hasSales = item.qty > 0 || item.amt > 0;
      if (hasSales) currentRank += 1;
      return {
        ...item,
        hasSales,
        rank: hasSales ? currentRank : null,
      };
    });

    const soldCount = ranked.filter(r => r.hasSales).length;

    return { ranked, totalAmt, totalQty, soldCount };
  }, [sales, products, productSortBy]);

  const top15SoldProducts = useMemo(
    () => productRankData.ranked.filter(p => p.hasSales).slice(0, 15),
    [productRankData.ranked]
  );

  const filteredRankedProducts = useMemo(() => {
    const term = productRankSearch.trim().toLowerCase();
    if (!term) return productRankData.ranked;
    const tokens = term.split(/\s+/).filter(Boolean);
    return productRankData.ranked.filter(p => {
      const lowerName = p.name.toLowerCase();
      return tokens.every(t => lowerName.includes(t));
    });
  }, [productRankData.ranked, productRankSearch]);

  const isTopProductsExpanded = showAllTopProducts && !selectedPatient;

  const getProductPercent = (p: { qty: number; amt: number }) => {
    if (productSortBy === "qty") {
      return productRankData.totalQty > 0
        ? Math.round((p.qty / productRankData.totalQty) * 100)
        : 0;
    }
    return productRankData.totalAmt > 0
      ? Math.round((p.amt / productRankData.totalAmt) * 100)
      : 0;
  };

  const patientNameById = useMemo(() => {
    const map = new Map<string, string>();
    patients.forEach(p => {
      if (p?.id) map.set(String(p.id), p.name || "");
    });
    return map;
  }, [patients]);

  const selectedPatientFamilyIds = useMemo(() => {
    if (!selectedPatient) return new Set<string>();
    const ids = new Set<string>([String(selectedPatient.id)]);
    patients.forEach(p => {
      if (
        p.representative_id === selectedPatient.id ||
        (selectedPatient.representative_id && p.representative_id === selectedPatient.representative_id)
      ) {
        ids.add(String(p.id));
      }
    });
    return ids;
  }, [selectedPatient, patients]);

  const hasFamilyMembers = selectedPatientFamilyIds.size > 1;

  // 선택된 고객 구매 이력 (날짜 역순 정렬)
  const selectedPatientSales = useMemo(() => {
    if (!selectedPatient) return [];
    const targetIds = includeFamilyInHistory
      ? selectedPatientFamilyIds
      : new Set<string>([String(selectedPatient.id)]);
    const targetNames = new Set<string>();
    patients.forEach(p => {
      if (targetIds.has(String(p.id)) && p.name?.trim()) {
        targetNames.add(p.name.trim());
      }
    });
    if (selectedPatient.name?.trim()) targetNames.add(selectedPatient.name.trim());
    const allPatientIds = new Set(patients.map(p => String(p.id)));

    return sales
      .filter(s => {
        const sPid = s.patient_id ? String(s.patient_id) : null;
        if (sPid && allPatientIds.has(sPid)) {
          return targetIds.has(sPid);
        }
        const sName = (s.patient_name || "").trim();
        return sName !== "" && targetNames.has(sName);
      })
      .sort((a, b) => {
        const dateCmp = (b.sale_date || "").localeCompare(a.sale_date || "");
        if (dateCmp !== 0) return dateCmp;
        return (b.created_at || "").localeCompare(a.created_at || "");
      });
  }, [selectedPatient, includeFamilyInHistory, selectedPatientFamilyIds, patients, sales]);

  const selectedPatientSalesTotal = useMemo(
    () => selectedPatientSales.reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0),
    [selectedPatientSales]
  );

  const filteredHistorySales = useMemo(() => {
    let list = [...sales];
    if (historySearch) {
      const term = historySearch.toLowerCase();
      list = list.filter(s => {
        const pt = patients.find(p => p.id === s.patient_id);
        return (
          s.patient_name?.toLowerCase().includes(term) ||
          pt?.custom_id?.toLowerCase().includes(term) ||
          pt?.phone?.includes(term) ||
          s.sale_date?.includes(term) ||
          s.payment_method?.includes(term) ||
          s.items?.some((i: any) => i.name.toLowerCase().includes(term))
        );
      });
    }
    return list.sort((a, b) => {
      const dateA = new Date(a.sale_date).getTime();
      const dateB = new Date(b.sale_date).getTime();
      return sortOrder === "desc" ? dateB - dateA : dateA - dateB;
    });
  }, [sales, patients, historySearch, sortOrder]);

  return (
    <div className="w-full h-[calc(100vh-32px)] flex flex-col space-y-3 overflow-hidden max-w-[1700px] mx-auto pb-2">
      <div className="bg-white px-5 py-3 rounded-2xl shadow-sm border border-slate-200 flex justify-between items-center flex-shrink-0">
        <h1 className="text-lg font-extrabold text-slate-900">판매 관리</h1>
        <div className="flex bg-slate-100 p-1 rounded-xl">
          <button
            onClick={() => {
              setActiveTab("register");
              resetForm();
            }}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition ${
              activeTab === "register"
                ? "bg-white text-teal-900 shadow-sm"
                : "text-slate-500 hover:text-slate-700"
            }`}
          >
            판매 등록
          </button>
          <button
            onClick={() => setActiveTab("history")}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition ${
              activeTab === "history"
                ? "bg-white text-teal-900 shadow-sm"
                : "text-slate-500 hover:text-slate-700"
            }`}
          >
            전체 내역
          </button>
        </div>
      </div>

      {activeTab === "register" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 flex-1 min-h-0">
          {/* 1열: 새 판매 등록 폼 */}
          <div className="lg:col-span-5 bg-white rounded-3xl shadow-sm border border-slate-200 flex flex-col p-5 overflow-y-auto space-y-4">
            <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#528771]"></span> 새 판매 등록
            </h2>

            <form onSubmit={handleSubmit} className="flex flex-col h-full space-y-4">
              <div>
                <label className="block font-bold text-slate-700 text-xs mb-1.5">결제 수단</label>
                <div className="flex flex-wrap gap-1">
                  {PAYMENT_METHODS.map(m => (
                    <button
                      type="button"
                      key={m}
                      onClick={() => setPaymentMethod(m)}
                      className={`px-3 py-1.5 rounded-lg font-bold transition-all border text-[11px] ${
                        paymentMethod === m
                          ? "bg-[#528771] text-white border-[#528771] shadow-sm"
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-12 gap-3">
                <div className="col-span-4">
                  <label className="block font-bold text-slate-700 text-xs mb-1">판매일자 *</label>
                  <input
                    type="date"
                    value={saleDate}
                    onChange={e => setSaleDate(e.target.value)}
                    required
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-[#528771]"
                  />
                </div>
                <div className="col-span-3">
                  <label className="block font-bold text-teal-800 text-xs mb-1">피드백(일뒤)</label>
                  <input
                    type="number"
                    placeholder="예: 7"
                    value={feedbackDay}
                    onChange={e => setFeedbackDay(e.target.value)}
                    className="w-full p-2.5 bg-teal-50 border border-teal-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-[#528771]"
                  />
                </div>
                <div className="col-span-5 relative">
                  <label className="block font-bold text-slate-700 text-xs mb-1">고객 선택 *</label>
                  <input
                    type="text"
                    placeholder="이름/ID/전화번호 검색..."
                    value={patientSearch}
                    onChange={e => setPatientSearch(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-[#528771]"
                  />
                  {patientSearch && (
                    <div className="absolute z-20 w-full max-h-40 overflow-y-auto border border-slate-200 rounded-xl bg-white shadow-xl mt-1">
                      {patients
                        .filter(
                          p =>
                            p.name?.toLowerCase().includes(patientSearch.toLowerCase()) ||
                            p.custom_id?.toLowerCase().includes(patientSearch.toLowerCase()) ||
                            p.phone?.includes(patientSearch)
                        )
                        .map(p => (
                          <div
                            key={p.id}
                            onClick={() => {
                              setSelectedPatient(p);
                              setIncludeFamilyInHistory(false);
                              setPatientSearch("");
                            }}
                            className="p-2.5 hover:bg-teal-50 cursor-pointer flex justify-between items-center border-b border-slate-100 last:border-none"
                          >
                            <span className="font-extrabold text-slate-900 text-xs">{p.name}</span>
                            <span className="font-bold text-slate-500 text-[11px]">
                              {getCustomerDisplayInfo(p)}
                            </span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>

              {selectedPatient && (
                <div className="p-2 bg-teal-50/80 border border-teal-200 rounded-lg flex justify-between items-center -mt-2">
                  <span className="font-extrabold text-teal-900 text-xs">
                    선택됨: {selectedPatient.name}
                    {selectedPatient.custom_id ? ` (${selectedPatient.custom_id})` : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPatient(null);
                      setIncludeFamilyInHistory(false);
                    }}
                    className="text-[11px] text-rose-600 font-bold hover:underline"
                  >
                    변경
                  </button>
                </div>
              )}

              <div className="relative">
                <label className="block font-bold text-slate-700 text-xs mb-1">
                  제품/옵션 선택 *{" "}
                  <span className="text-[10px] font-semibold text-slate-400">(수량 소수점 한 자리 입력 가능)</span>
                </label>
                <input
                  type="text"
                  placeholder="+ 제품명 검색하여 추가..."
                  value={productSearch}
                  onChange={e => setProductSearch(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-[#528771]"
                />

                {productSearch && (
                  <div className="absolute z-10 w-full max-h-40 overflow-y-auto border border-slate-200 rounded-xl bg-white shadow-xl mt-1">
                    {products
                      .filter(pr => pr.name?.toLowerCase().includes(productSearch.toLowerCase()))
                      .flatMap(pr => {
                        if (pr.options && pr.options.length > 0) {
                          return pr.options.map((opt: any, idx: number) => (
                            <div
                              key={`${pr.id}-${idx}`}
                              onClick={() => handleAddProduct(pr, opt)}
                              className="p-2.5 hover:bg-teal-50 cursor-pointer flex justify-between items-center border-b border-slate-100 last:border-none"
                            >
                              <span className="font-extrabold text-slate-900 text-xs">
                                {pr.name}{" "}
                                <span className="text-teal-700 bg-teal-100/50 px-1 rounded">
                                  [{opt.name}]
                                </span>
                              </span>
                              <span className="font-extrabold text-teal-800 text-xs">
                                {opt.price?.toLocaleString()}원
                              </span>
                            </div>
                          ));
                        } else {
                          return (
                            <div
                              key={pr.id}
                              onClick={() => handleAddProduct(pr)}
                              className="p-2.5 hover:bg-teal-50 cursor-pointer flex justify-between items-center border-b border-slate-100 last:border-none"
                            >
                              <span className="font-extrabold text-slate-900 text-xs">{pr.name}</span>
                              <span className="font-extrabold text-teal-800 text-xs">
                                {pr.price?.toLocaleString()}원
                              </span>
                            </div>
                          );
                        }
                      })}
                  </div>
                )}

                <div className="space-y-1.5 mt-2">
                  {selectedProducts.map(p => (
                    <div
                      key={p.uniqueId}
                      className="flex flex-col sm:flex-row sm:items-center justify-between p-2.5 bg-white border border-slate-200 shadow-sm rounded-xl gap-1.5"
                    >
                      <div className="flex flex-col">
                        <span className="font-extrabold text-slate-900 text-xs">{p.name}</span>
                        <span className="text-[10px] font-bold text-slate-500">
                          {p.price?.toLocaleString()}원
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 self-end sm:self-auto">
                        <button
                          type="button"
                          onClick={() => handleQuantity(p.uniqueId, -1)}
                          className="w-6 h-6 bg-slate-50 border border-slate-200 rounded text-xs font-black text-slate-700 hover:bg-slate-100"
                        >
                          -
                        </button>

                        <input
                          type="text"
                          inputMode="decimal"
                          value={p.rawQty ?? String(p.quantity)}
                          onChange={e => handleManualQuantity(p.uniqueId, e.target.value, false)}
                          onBlur={() => handleQuantityBlur(p.uniqueId, false)}
                          className="w-12 h-6 text-center text-xs font-extrabold text-slate-900 border border-slate-200 rounded focus:outline-none focus:border-[#528771]"
                        />

                        <button
                          type="button"
                          onClick={() => handleQuantity(p.uniqueId, 1)}
                          className="w-6 h-6 bg-slate-50 border border-slate-200 rounded text-xs font-black text-slate-700 hover:bg-slate-100"
                        >
                          +
                        </button>
                        <span className="font-extrabold text-[#528771] ml-1 w-20 text-right text-xs tabular-nums">
                          {Math.round((Number(p.price) || 0) * (Number(p.quantity) || 0)).toLocaleString()}원
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedProducts(selectedProducts.filter(x => x.uniqueId !== p.uniqueId))
                          }
                          className="text-red-400 ml-1 hover:text-red-600 font-bold p-1 text-[10px]"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex-1"></div>

              <div className="flex justify-between items-center p-3.5 bg-teal-50/50 border border-teal-100 rounded-2xl">
                <span className="font-black text-slate-900 text-sm">총 결제금액</span>
                <span className="font-black text-[#2e5e49] text-xl tabular-nums">
                  {totalAmount.toLocaleString()}원
                </span>
              </div>

              <div>
                <textarea
                  value={memo}
                  onChange={e => setMemo(e.target.value)}
                  rows={3}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold resize-none focus:outline-none focus:border-[#528771]"
                  placeholder="특이사항 입력..."
                />
              </div>

              <div>
                <button
                  type="submit"
                  className="w-full py-3 bg-[#528771] hover:bg-[#3d6856] text-white font-black text-sm rounded-xl transition shadow-sm"
                >
                  판매 등록하기
                </button>
              </div>
            </form>
          </div>

          {/* 2열: 고객 미선택 시 인기 제품 TOP (상세 펼쳐 보기·검색 지원) / 고객 선택 시 해당 고객 구매 이력 */}
          <div className="lg:col-span-3 flex flex-col gap-3 min-h-0 overflow-hidden">
            {selectedPatient ? (
              <div className="bg-white rounded-3xl shadow-sm border border-teal-200 flex flex-col flex-1 min-h-0 p-4 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-1.5 mb-2.5 pb-2 border-b border-slate-100 flex-shrink-0">
                  <div className="min-w-0">
                    <h3 className="text-xs font-extrabold text-slate-900 truncate">
                      🛍️ {selectedPatient.name} 님 구매 이력
                    </h3>
                    <p className="text-[10px] font-bold text-[#528771] mt-0.5 tabular-nums">
                      총 {selectedPatientSales.length}건 · {selectedPatientSalesTotal.toLocaleString()}원
                    </p>
                  </div>
                  {hasFamilyMembers && (
                    <button
                      type="button"
                      onClick={() => setIncludeFamilyInHistory(prev => !prev)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition whitespace-nowrap ${
                        includeFamilyInHistory
                          ? "bg-teal-700 text-white border-teal-700"
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {includeFamilyInHistory ? "가족 포함 ✓" : "가족 포함"}
                    </button>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 hide-scrollbar">
                  {selectedPatientSales.length === 0 ? (
                    <div className="text-xs font-bold text-slate-400 text-center py-12">
                      구매 이력이 없습니다.
                    </div>
                  ) : (
                    selectedPatientSales.map(s => {
                      const isFamilySale =
                        includeFamilyInHistory &&
                        s.patient_id &&
                        String(s.patient_id) !== String(selectedPatient.id);
                      const ownerName = isFamilySale
                        ? patientNameById.get(String(s.patient_id)) || s.patient_name || ""
                        : "";

                      return (
                        <div
                          key={s.id}
                          className="p-2.5 bg-slate-50 hover:bg-teal-50/60 border border-slate-200/80 rounded-xl transition-colors group relative flex flex-col gap-1"
                        >
                          <div className="flex justify-between items-center gap-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[10.5px] font-extrabold text-slate-800 tabular-nums whitespace-nowrap">
                                {s.sale_date}
                              </span>
                              {s.payment_method && (
                                <span className="text-[9px] font-bold text-slate-500 bg-white border border-slate-200 px-1 py-0.2 rounded whitespace-nowrap">
                                  {s.payment_method}
                                </span>
                              )}
                              {ownerName && (
                                <span className="text-[9px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1 py-0.2 rounded whitespace-nowrap">
                                  {ownerName}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] font-black text-[#528771] tabular-nums whitespace-nowrap">
                              {Number(s.total_amount || 0).toLocaleString()}원
                            </span>
                          </div>

                          <div className="text-[10.5px] font-bold text-slate-700 leading-snug break-words">
                            {s.items?.map((i: any) => `${i.name}(${i.quantity})`).join(", ") || "-"}
                          </div>

                          {(s.memo || s.feedback_day) && (
                            <div className="flex items-center justify-between gap-1 text-[9.5px] text-slate-500">
                              <span className="truncate font-semibold" title={s.memo || ""}>
                                {s.memo || ""}
                              </span>
                              {s.feedback_day && (
                                <span className="text-teal-700 bg-teal-50 border border-teal-100 px-1 rounded font-bold flex-shrink-0">
                                  +{s.feedback_day}일
                                </span>
                              )}
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(s)}
                            className="absolute top-2 right-2 text-[9.5px] font-bold text-white bg-slate-800 px-1.5 py-0.5 rounded shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
                          >
                            수정
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div
                className={`bg-white rounded-3xl shadow-sm border border-slate-200 flex flex-col flex-1 min-h-0 overflow-hidden ${
                  showAllTopProducts ? "p-4" : "p-5"
                }`}
              >
                {/* 헤더 */}
                <div className="flex items-center justify-between gap-2 mb-2.5 flex-shrink-0">
                  <h3 className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5 truncate">
                    {showAllTopProducts ? "📋 전체 제품 판매 현황" : "🔥 인기 제품 TOP"}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAllTopProducts(prev => !prev);
                      setProductRankSearch("");
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition whitespace-nowrap shrink-0 ${
                      showAllTopProducts
                        ? "bg-slate-700 text-white hover:bg-slate-800"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {showAllTopProducts ? "접기" : "상세 보기"}
                  </button>
                </div>

                {/* 펼쳐 보기 시 검색 & 정렬 컨트롤 */}
                {showAllTopProducts && (
                  <div className="flex-shrink-0 mb-2.5 space-y-2 pb-2 border-b border-slate-100">
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="제품명·옵션 검색 (미판매 포함)..."
                        value={productRankSearch}
                        onChange={e => setProductRankSearch(e.target.value)}
                        className="w-full px-3 py-1.5 pr-7 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-[#528771]"
                      />
                      {productRankSearch && (
                        <button
                          type="button"
                          onClick={() => setProductRankSearch("")}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-[11px] font-bold"
                          title="검색어 지우기"
                        >
                          ✕
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold text-slate-400 tabular-nums truncate">
                        {productRankSearch.trim()
                          ? `검색 ${filteredRankedProducts.length}개`
                          : `전체 ${productRankData.ranked.length}개 · 판매 ${productRankData.soldCount}개`}
                      </span>
                      <div className="flex bg-slate-100 p-0.5 rounded-lg shrink-0">
                        <button
                          type="button"
                          onClick={() => setProductSortBy("amt")}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition ${
                            productSortBy === "amt"
                              ? "bg-white text-teal-900 shadow-xs"
                              : "text-slate-500 hover:text-slate-700"
                          }`}
                        >
                          매출순
                        </button>
                        <button
                          type="button"
                          onClick={() => setProductSortBy("qty")}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition ${
                            productSortBy === "qty"
                              ? "bg-white text-teal-900 shadow-xs"
                              : "text-slate-500 hover:text-slate-700"
                          }`}
                        >
                          수량순
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* 목록 영역 */}
                <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1 hide-scrollbar">
                  {showAllTopProducts ? (
                    filteredRankedProducts.length === 0 ? (
                      <div className="text-xs font-bold text-slate-400 text-center py-10">
                        {productRankSearch.trim()
                          ? "검색 결과가 없습니다."
                          : "등록된 제품 데이터가 없습니다."}
                      </div>
                    ) : (
                      filteredRankedProducts.map(p => {
                        const percent = getProductPercent(p);
                        const rankBadgeClass = !p.hasSales
                          ? "bg-slate-100 text-slate-400 border-slate-200"
                          : p.rank === 1
                          ? "bg-amber-100 text-amber-800 border-amber-200"
                          : p.rank === 2
                          ? "bg-slate-200 text-slate-700 border-slate-300"
                          : p.rank === 3
                          ? "bg-orange-100 text-orange-800 border-orange-200"
                          : "bg-white text-slate-500 border-slate-200";

                        return (
                          <div
                            key={p.name}
                            className={`px-2.5 py-2 rounded-xl border transition flex flex-col gap-1 ${
                              p.hasSales
                                ? "bg-slate-50 hover:bg-teal-50/50 border-slate-100"
                                : "bg-slate-50/50 border-dashed border-slate-200"
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`min-w-[20px] h-5 px-1 rounded-md border text-[10px] font-black flex items-center justify-center shrink-0 tabular-nums ${rankBadgeClass}`}
                              >
                                {p.hasSales ? p.rank : "-"}
                              </span>
                              <span
                                className={`text-[11px] truncate flex-1 ${
                                  p.hasSales
                                    ? "font-extrabold text-slate-900"
                                    : "font-bold text-slate-500"
                                }`}
                                title={p.name}
                              >
                                {p.name}
                              </span>
                              {!p.hasSales && (
                                <span className="text-[9.5px] font-bold text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded shrink-0">
                                  미판매
                                </span>
                              )}
                            </div>

                            <div className="flex items-center justify-between text-[10.5px] tabular-nums pl-[26px]">
                              <span
                                className={
                                  p.hasSales
                                    ? "font-bold text-slate-600"
                                    : "font-semibold text-slate-400"
                                }
                              >
                                {roundTo1(p.qty)}개
                                {p.hasSales && (
                                  <span className="text-slate-400 font-semibold ml-1.5">
                                    · {percent}%
                                  </span>
                                )}
                              </span>
                              <span
                                className={
                                  p.hasSales
                                    ? "font-black text-[#528771]"
                                    : "font-bold text-slate-400"
                                }
                              >
                                {p.amt.toLocaleString()}원
                              </span>
                            </div>

                            {p.hasSales && (
                              <div className="ml-[26px] bg-slate-200/80 rounded-full h-1 overflow-hidden">
                                <div
                                  className="bg-[#528771] h-full rounded-full transition-all duration-300"
                                  style={{ width: `${Math.min(100, percent)}%` }}
                                ></div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )
                  ) : top15SoldProducts.length === 0 ? (
                    <div className="text-xs font-bold text-slate-400 text-center py-8">
                      판매 데이터가 없습니다.
                    </div>
                  ) : (
                    top15SoldProducts.map(p => {
                      const percent = getProductPercent(p);
                      return (
                        <div
                          key={p.name}
                          className="flex justify-between items-center gap-2 text-[10px] bg-slate-50 p-2 rounded-lg border border-slate-100"
                        >
                          <div className="flex items-center gap-1 min-w-0 flex-1">
                            <span className="font-extrabold text-slate-800 truncate" title={p.name}>
                              {p.rank}. {p.name}
                            </span>
                            <span className="text-slate-400 font-bold flex-shrink-0 tabular-nums">
                              ({roundTo1(p.qty)})
                            </span>
                          </div>
                          <div className="font-black text-slate-900 flex-shrink-0 text-right tabular-nums whitespace-nowrap">
                            {p.amt.toLocaleString()}{" "}
                            <span className="text-teal-700 font-bold ml-0.5">({percent}%)</span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {!isTopProductsExpanded && (
              <div className="grid grid-cols-1 gap-2 bg-white p-4 rounded-3xl shadow-sm border border-slate-200 flex-shrink-0">
                <div className="flex justify-between items-center p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[11px] font-bold text-slate-500">이번 달 건수</span>
                  <span className="text-base font-black text-slate-900">{totalCount}건</span>
                </div>
                <div className="flex justify-between items-center p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[11px] font-bold text-slate-500">이번 달 매출</span>
                  <span className="text-base font-black text-[#528771] tabular-nums">
                    {totalSum.toLocaleString()}원
                  </span>
                </div>
                <div className="flex justify-between items-center p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[11px] font-bold text-slate-500">평균 객단가</span>
                  <span className="text-base font-black text-slate-900 tabular-nums">
                    {avgPrice.toLocaleString()}원
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* 3열: 최근 판매 내역 */}
          <div className="lg:col-span-4 bg-white rounded-3xl shadow-sm border border-slate-200 flex flex-col p-4 overflow-hidden">
            <h3 className="text-xs font-extrabold text-slate-900 mb-2.5 flex items-center justify-between">
              <span>최근 판매 내역</span>
              <span className="text-[10px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-md">
                총 {sales.length}건
              </span>
            </h3>

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 hide-scrollbar">
              {sales.map(s => (
                <div
                  key={s.id}
                  className="py-2 px-3 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl transition-colors cursor-default group relative flex flex-col justify-between"
                >
                  <div className="flex justify-between items-center">
                    <div className="flex items-baseline gap-2 overflow-hidden">
                      <span className="font-black text-slate-900 text-xs truncate">{s.patient_name}</span>
                      <span className="text-[10px] font-bold text-slate-400 whitespace-nowrap">
                        ({s.sale_date} · {s.payment_method})
                      </span>
                    </div>
                    <span className="font-black text-[#528771] text-xs whitespace-nowrap ml-2 tabular-nums">
                      {s.total_amount?.toLocaleString()}원
                    </span>
                  </div>
                  <div className="text-[10px] font-bold text-slate-600 truncate mt-0.5 flex justify-between">
                    <span>{s.items?.map((i: any) => `${i.name}(${i.quantity})`).join(", ")}</span>
                    {s.feedback_day && (
                      <span className="text-teal-600 bg-teal-50 px-1 rounded ml-1">
                        +{s.feedback_day}일
                      </span>
                    )}
                  </div>

                  <button
                    onClick={() => handleOpenEditModal(s)}
                    className="absolute top-2 right-2 text-[10px] font-bold text-white bg-slate-800 px-2 py-0.5 rounded shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    수정
                  </button>
                </div>
              ))}
              {sales.length === 0 && (
                <div className="text-xs font-bold text-slate-400 text-center py-8">
                  등록된 내역이 없습니다.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 탭 2: 전체 내역 조회 */}
      {activeTab === "history" && (
        <div className="flex-1 bg-white rounded-3xl shadow-sm border border-slate-200 flex flex-col overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-center bg-slate-50/50 gap-3">
            <div className="flex items-center gap-3 w-full sm:w-auto">
              <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2 h-2 rounded-full bg-[#528771]"></span> 전체 판매 내역 목록
              </h2>
              <span className="text-xs font-bold text-slate-500 whitespace-nowrap">
                총 {filteredHistorySales.length}건
              </span>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
              <input
                type="text"
                placeholder="날짜, 고객명, 제품명 검색..."
                value={historySearch}
                onChange={e => setHistorySearch(e.target.value)}
                className="w-full sm:w-64 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-[#528771]"
              />
              <button
                onClick={() => setSortOrder(sortOrder === "desc" ? "asc" : "desc")}
                className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 transition whitespace-nowrap shadow-xs"
              >
                {sortOrder === "desc" ? "📅 최신순 ↓" : "📅 과거순 ↑"}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-x-auto overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/80 text-slate-600 sticky top-0 backdrop-blur-md z-10 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-bold whitespace-nowrap w-[110px]">판매일자</th>
                  <th className="py-3 px-4 font-bold whitespace-nowrap w-[90px]">고객명</th>
                  <th className="py-3 px-4 font-bold whitespace-nowrap w-[100px]">ID</th>
                  <th className="py-3 px-4 font-bold w-[220px]">판매 상품 내역</th>
                  <th className="py-3 px-4 font-extrabold w-auto min-w-[250px] text-slate-800">코멘트</th>
                  <th className="py-3 px-4 font-bold text-center whitespace-nowrap w-[80px]">피드백</th>
                  <th className="py-3 px-4 font-bold text-center whitespace-nowrap w-[90px]">결제수단</th>
                  <th className="py-3 px-4 font-bold text-right whitespace-nowrap w-[110px]">총 결제금액</th>
                  <th className="py-3 px-4 font-bold text-center whitespace-nowrap w-[90px]">관리</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredHistorySales.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400 font-bold">
                      검색된 판매 내역이 없습니다.
                    </td>
                  </tr>
                ) : (
                  filteredHistorySales.map(s => {
                    const pt = patients.find(p => p.id === s.patient_id);
                    const ptId = pt?.custom_id || "-";

                    return (
                      <tr key={s.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 px-4 font-extrabold text-slate-800 whitespace-nowrap">
                          {s.sale_date}
                        </td>
                        <td className="py-3 px-4 font-extrabold text-slate-900 whitespace-nowrap">
                          {s.patient_name}
                        </td>
                        <td className="py-3 px-4 font-bold text-slate-600 whitespace-nowrap">{ptId}</td>

                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-700 max-w-[250px] leading-tight">
                            {s.items?.map((i: any) => `${i.name}(${i.quantity})`).join(", ")}
                          </div>
                        </td>

                        <td className="py-3 px-4 text-slate-600 font-medium whitespace-normal break-words max-w-md">
                          {s.memo || "-"}
                        </td>

                        <td className="py-3 px-4 font-bold text-teal-700 text-center whitespace-nowrap">
                          {s.feedback_day ? `+${s.feedback_day}일` : "-"}
                        </td>

                        <td className="py-3 px-4 font-bold text-slate-600 text-center whitespace-nowrap">
                          {s.payment_method}
                        </td>
                        <td className="py-3 px-4 font-black text-[#528771] text-right whitespace-nowrap tabular-nums">
                          {s.total_amount?.toLocaleString()}원
                        </td>
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          <div className="flex justify-center gap-1.5">
                            <button
                              onClick={() => handleOpenEditModal(s)}
                              className="text-[11px] font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 px-2.5 py-1 rounded-md transition"
                            >
                              수정
                            </button>
                            <button
                              onClick={() => handleDelete(s.id)}
                              className="text-[11px] font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-md transition"
                            >
                              삭제
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 판매 내역 수정 팝업 모달 */}
      {isEditModalOpen && (
        <div
          onClick={() => setIsEditModalOpen(false)}
          className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 cursor-pointer"
        >
          <div
            className="bg-white w-full max-w-xl max-h-[90vh] rounded-3xl p-6 shadow-2xl border border-slate-200 flex flex-col cursor-default"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex justify-between items-center border-b pb-3 mb-4 shrink-0">
              <h3 className="text-base font-bold text-slate-900">판매 내역 수정</h3>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center font-bold text-slate-600 hover:bg-slate-200"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleUpdateSubmit} className="flex-1 overflow-y-auto pr-2 space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">결제 수단</label>
                <div className="flex flex-wrap gap-1">
                  {PAYMENT_METHODS.map(m => (
                    <button
                      type="button"
                      key={m}
                      onClick={() => setEditPaymentMethod(m)}
                      className={`px-3 py-1.5 rounded-lg font-bold transition-all border text-[11px] ${
                        editPaymentMethod === m
                          ? "bg-[#528771] text-white border-[#528771] shadow-sm"
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-12 gap-3">
                <div className="col-span-4">
                  <label className="block font-bold text-slate-700 mb-1">판매일자 *</label>
                  <input
                    type="date"
                    value={editSaleDate}
                    onChange={e => setEditSaleDate(e.target.value)}
                    required
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold focus:outline-none focus:border-[#528771]"
                  />
                </div>
                <div className="col-span-3">
                  <label className="block font-bold text-teal-800 mb-1">피드백(일뒤)</label>
                  <input
                    type="number"
                    placeholder="예: 7"
                    value={editFeedbackDay}
                    onChange={e => setEditFeedbackDay(e.target.value)}
                    className="w-full p-2.5 bg-teal-50 border border-teal-200 rounded-xl font-semibold focus:outline-none focus:border-[#528771]"
                  />
                </div>
                <div className="col-span-5 relative">
                  <label className="block font-bold text-slate-700 mb-1">고객 선택 *</label>
                  <input
                    type="text"
                    placeholder="검색..."
                    value={editPatientSearch}
                    onChange={e => setEditPatientSearch(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold focus:outline-none focus:border-[#528771]"
                  />
                  {editPatientSearch && (
                    <div className="absolute z-20 w-full max-h-40 overflow-y-auto border border-slate-200 rounded-xl bg-white shadow-xl mt-1">
                      {patients
                        .filter(
                          p =>
                            p.name?.toLowerCase().includes(editPatientSearch.toLowerCase()) ||
                            p.custom_id?.toLowerCase().includes(editPatientSearch.toLowerCase()) ||
                            p.phone?.includes(editPatientSearch)
                        )
                        .map(p => (
                          <div
                            key={p.id}
                            onClick={() => {
                              setEditSelectedPatient(p);
                              setEditPatientSearch("");
                            }}
                            className="p-2.5 hover:bg-teal-50 cursor-pointer flex justify-between items-center border-b border-slate-100 last:border-none"
                          >
                            <span className="font-extrabold text-slate-900">{p.name}</span>
                            <span className="font-bold text-slate-500">{getCustomerDisplayInfo(p)}</span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>

              {editSelectedPatient && (
                <div className="p-2.5 bg-teal-50/80 border border-teal-200 rounded-xl flex justify-between items-center">
                  <span className="font-extrabold text-teal-900">
                    선택된 고객: {editSelectedPatient.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditSelectedPatient(null)}
                    className="text-rose-600 font-bold hover:underline"
                  >
                    변경
                  </button>
                </div>
              )}

              <div className="relative">
                <label className="block font-bold text-slate-700 mb-1">
                  제품/옵션 선택 *{" "}
                  <span className="text-[10px] font-semibold text-slate-400">(수량 소수점 한 자리 입력 가능)</span>
                </label>
                <input
                  type="text"
                  placeholder="+ 제품명 검색하여 추가..."
                  value={editProductSearch}
                  onChange={e => setEditProductSearch(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold focus:outline-none focus:border-[#528771]"
                />

                {editProductSearch && (
                  <div className="absolute z-10 w-full max-h-40 overflow-y-auto border border-slate-200 rounded-xl bg-white shadow-xl mt-1">
                    {products
                      .filter(pr => pr.name?.toLowerCase().includes(editProductSearch.toLowerCase()))
                      .flatMap(pr => {
                        if (pr.options && pr.options.length > 0) {
                          return pr.options.map((opt: any, idx: number) => (
                            <div
                              key={`${pr.id}-${idx}`}
                              onClick={() => handleEditAddProduct(pr, opt)}
                              className="p-2.5 hover:bg-teal-50 cursor-pointer flex justify-between items-center border-b border-slate-100 last:border-none"
                            >
                              <span className="font-extrabold text-slate-900">
                                {pr.name}{" "}
                                <span className="text-teal-700 bg-teal-100/50 px-1 rounded">
                                  [{opt.name}]
                                </span>
                              </span>
                              <span className="font-extrabold text-teal-800">
                                {opt.price?.toLocaleString()}원
                              </span>
                            </div>
                          ));
                        } else {
                          return (
                            <div
                              key={pr.id}
                              onClick={() => handleEditAddProduct(pr)}
                              className="p-2.5 hover:bg-teal-50 cursor-pointer flex justify-between items-center border-b border-slate-100 last:border-none"
                            >
                              <span className="font-extrabold text-slate-900">{pr.name}</span>
                              <span className="font-extrabold text-teal-800">
                                {pr.price?.toLocaleString()}원
                              </span>
                            </div>
                          );
                        }
                      })}
                  </div>
                )}

                <div className="space-y-2 mt-2">
                  {editSelectedProducts.map(p => (
                    <div
                      key={p.uniqueId}
                      className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-100 rounded-xl"
                    >
                      <div className="flex flex-col">
                        <span className="font-extrabold text-slate-900">{p.name}</span>
                        <span className="text-slate-500">{p.price?.toLocaleString()}원</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleEditQuantity(p.uniqueId, -1)}
                          className="w-6 h-6 bg-white border rounded font-bold"
                        >
                          -
                        </button>

                        <input
                          type="text"
                          inputMode="decimal"
                          value={p.rawQty ?? String(p.quantity)}
                          onChange={e => handleManualQuantity(p.uniqueId, e.target.value, true)}
                          onBlur={() => handleQuantityBlur(p.uniqueId, true)}
                          className="w-12 h-6 text-center font-extrabold text-slate-900 border border-slate-200 rounded focus:outline-none focus:border-[#528771]"
                        />

                        <button
                          type="button"
                          onClick={() => handleEditQuantity(p.uniqueId, 1)}
                          className="w-6 h-6 bg-white border rounded font-bold"
                        >
                          +
                        </button>
                        <span className="font-extrabold text-teal-900 ml-2 w-20 text-right tabular-nums">
                          {Math.round((Number(p.price) || 0) * (Number(p.quantity) || 0)).toLocaleString()}원
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditSelectedProducts(
                              editSelectedProducts.filter(x => x.uniqueId !== p.uniqueId)
                            )
                          }
                          className="text-red-400 ml-2 hover:text-red-600 font-bold"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-between items-center p-3 bg-slate-50 rounded-xl font-extrabold text-sm">
                <span>총 결제금액</span>
                <span className="text-[#528771] text-base tabular-nums">
                  {editTotalAmount.toLocaleString()}원
                </span>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">비고</label>
                <textarea
                  value={editMemo}
                  onChange={e => setEditMemo(e.target.value)}
                  rows={3}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold resize-none focus:outline-none focus:border-[#528771]"
                  placeholder="특이사항 입력..."
                />
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-4 py-2.5 bg-slate-100 text-slate-700 font-bold rounded-xl hover:bg-slate-200 transition"
                >
                  취소
                </button>
                <button
                  type="submit"
                  className="px-6 py-2.5 bg-[#528771] text-white font-bold rounded-xl hover:bg-[#3d6856] transition shadow-sm"
                >
                  수정 완료
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}