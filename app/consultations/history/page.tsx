"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/app/lib/supabase";
import Link from "next/link";

function ConsultationHistoryContent() {
  const searchParams = useSearchParams();
  const targetId = searchParams.get("id") || searchParams.get("consultationId");

  const [consultations, setConsultations] = useState<any[]>([]);
  const [selectedConsultation, setSelectedConsultation] = useState<any | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  useEffect(() => {
    fetchConsultations();
  }, []);

  // URL 파라미터(?id=...)로 넘어온 경우 해당 상담 기록 자동 선택 및 스크롤
  useEffect(() => {
    if (!targetId || consultations.length === 0) return;
    const matched = consultations.find((c: any) => String(c.id) === String(targetId));
    if (matched) {
      setSelectedConsultation(matched);
      setTimeout(() => {
        document.getElementById(`consultation-item-${matched.id}`)?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }, 80);
    }
  }, [targetId, consultations]);

  const fetchConsultations = async () => {
    const { data, error } = await supabase
      .from("consultations")
      .select("*, patients(name, phone, custom_id, gender, birth_year)");

    if (error) {
      console.error("상담 기록 로딩 에러:", error.message);
      return;
    }

    if (data) {
      const sortedData = data.sort((a: any, b: any) => {
        const dateA = new Date(a.consultation_date || a.created_at).getTime();
        const dateB = new Date(b.consultation_date || b.created_at).getTime();
        if (dateB !== dateA) {
          return dateB - dateA;
        }
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });

      const processed = await Promise.all(
        sortedData.map(async (c: any) => {
          if (c.image_urls && Array.isArray(c.image_urls) && c.image_urls.length > 0) {
            const signedUrls = await Promise.all(
              c.image_urls.map(async (path: string) => {
                if (path.startsWith("http")) return path;
                const { data: signedData } = await supabase.storage
                  .from("consultation-images")
                  .createSignedUrl(path, 60 * 60);
                return signedData?.signedUrl || "";
              })
            );
            return { ...c, display_image_urls: signedUrls.filter(Boolean) };
          }
          return { ...c, display_image_urls: [] };
        })
      );

      setConsultations(processed);
      if (processed.length > 0) {
        if (targetId) {
          const matched = processed.find((c: any) => String(c.id) === String(targetId));
          setSelectedConsultation(matched || processed[0]);
        } else if (!selectedConsultation) {
          setSelectedConsultation(processed[0]);
        }
      }
    }
  };

  const formatPatientName = (p: any) => {
    if (!p) return "알수없음";
    return p.custom_id ? `${p.name} (${p.custom_id})` : p.name;
  };

  const handleDelete = async (id: string) => {
    if (!confirm("정말 이 기록을 삭제하시겠습니까?")) return;
    const { error } = await supabase.from("consultations").delete().eq("id", id);
    if (error) {
      alert("삭제 실패: " + error.message);
    } else {
      alert("삭제되었습니다.");
      setSelectedConsultation(null);
      fetchConsultations();
    }
  };

  const filteredConsultations = consultations.filter(c => {
    const q = searchQuery.toLowerCase();
    const name = c.patients?.name?.toLowerCase() || "";
    const phone = c.patients?.phone?.toLowerCase() || "";
    const symptoms = c.symptoms?.toLowerCase() || "";
    const prescription = c.prescription?.toLowerCase() || "";
    const tongueTags = Array.isArray(c.tongue_tags) ? c.tongue_tags.join(" ").toLowerCase() : "";
    return name.includes(q) || phone.includes(q) || symptoms.includes(q) || prescription.includes(q) || tongueTags.includes(q);
  });

  return (
    <div className="w-full h-[calc(100vh-32px)] flex flex-col space-y-3 overflow-hidden max-w-[1700px] mx-auto pb-2">

      {/* 상단 헤더 */}
      <div className="bg-white px-5 py-3 rounded-2xl shadow-sm border border-slate-200 flex justify-between items-center flex-shrink-0">
        <h1 className="text-lg font-extrabold text-slate-900">상담 기록 조회</h1>
        <div className="flex items-center gap-2">
          <Link href="/consultations" className="px-4 py-1.5 bg-[#528771] hover:bg-[#3d6856] text-white rounded-xl font-bold text-xs transition shadow-sm whitespace-nowrap">
            + 새 상담 작성
          </Link>
        </div>
      </div>

      {/* 좌우 분할 레이아웃 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 flex-1 min-h-0">

        {/* 좌측: 리스트 창 */}
        <div className="lg:col-span-7 bg-white rounded-3xl shadow-sm border border-slate-200 flex flex-col overflow-hidden p-4">
          <div className="mb-3 flex-shrink-0">
            <input
              type="text"
              placeholder="고객명, 전화번호, 주호소, 처방내용, 설진태그 검색..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-[#528771] transition"
            />
          </div>

          <div className="text-[11px] font-bold text-slate-400 mb-2 px-1 flex-shrink-0">
            총 <span className="text-slate-900 font-extrabold">{filteredConsultations.length}</span> 건의 기록 (상담일자 최신순)
          </div>

          <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
            {filteredConsultations.length === 0 ? (
              <div className="py-16 text-center text-slate-400 text-xs font-bold">검색 결과가 없습니다.</div>
            ) : (
              filteredConsultations.map((c) => {
                const isSelected = selectedConsultation?.id === c.id;
                const dateStr = c.consultation_date || c.created_at?.split("T")[0];

                return (
                  <div
                    id={`consultation-item-${c.id}`}
                    key={c.id}
                    onClick={() => setSelectedConsultation(c)}
                    className={`p-3 rounded-2xl border transition cursor-pointer flex items-center justify-between gap-3 text-xs ${
                      isSelected
                        ? "bg-teal-50/70 border-teal-600 shadow-2xs"
                        : "bg-white border-slate-100 hover:bg-slate-50/80"
                    }`}
                  >
                    <div className="flex items-center gap-3 flex-shrink-0 w-40 whitespace-nowrap">
                      <span className="text-[11px] font-bold text-slate-500">{dateStr}</span>
                      <span className="font-extrabold text-slate-900 truncate" title={formatPatientName(c.patients)}>
                        {formatPatientName(c.patients)}
                      </span>
                    </div>

                    <div className="flex-1 min-w-0 flex items-center gap-2 overflow-hidden text-xs">
                      {c.symptoms && (
                        <span
                          className="bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-md font-semibold truncate min-w-0 max-w-full"
                          title={c.symptoms}
                        >
                          {c.symptoms}
                        </span>
                      )}
                      {c.prescription && (
                        <span
                          className={`bg-teal-50 text-teal-800 px-2.5 py-0.5 rounded-md font-bold truncate min-w-0 ${
                            c.symptoms ? "shrink-0 max-w-[45%]" : "max-w-full"
                          }`}
                          title={c.prescription}
                        >
                          {c.prescription}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1 flex-shrink-0">
                      {Array.isArray(c.tongue_tags) && c.tongue_tags.length > 0 ? (
                        c.tongue_tags.map((tag: string, idx: number) => (
                          <span key={idx} className="bg-amber-50 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded text-[10px] font-extrabold">
                            {tag}
                          </span>
                        ))
                      ) : (
                        <span className="text-slate-300 text-[10px] font-bold">-</span>
                      )}
                    </div>

                    <div className="text-slate-300 font-bold flex-shrink-0">›</div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* 우측: 클릭 시 상세 내용 표시 창 */}
        <div className="lg:col-span-5 bg-white rounded-3xl shadow-sm border border-slate-200 flex flex-col overflow-hidden p-5">
          {selectedConsultation ? (
            <div className="flex-1 overflow-y-auto space-y-4 pr-1">

              {/* 고객 요약 카드 */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <span>👤</span> {formatPatientName(selectedConsultation.patients)}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    연락처: <span className="font-semibold text-slate-700">{selectedConsultation.patients?.phone || "정보 없음"}</span>
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[11px] bg-teal-100 text-teal-900 font-bold px-3 py-1 rounded-xl">
                    {selectedConsultation.consultation_date || selectedConsultation.created_at?.split("T")[0]}
                  </span>
                </div>
              </div>

              {/* 상세 정보 카드 섹션 */}
              <div className="space-y-3 text-xs">

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3.5 bg-slate-50/60 rounded-2xl border border-slate-100">
                    <span className="text-[10px] font-bold text-slate-400 block mb-1">결제 금액 및 방식</span>
                    <span className="font-extrabold text-purple-900 text-sm">
                      {selectedConsultation.amount ? `${selectedConsultation.amount.toLocaleString()}원` : "0원"}
                      {selectedConsultation.payment_method ? ` (${selectedConsultation.payment_method})` : ""}
                    </span>
                  </div>

                  <div className="p-3.5 bg-slate-50/60 rounded-2xl border border-slate-100">
                    <span className="text-[10px] font-bold text-slate-400 block mb-1">설진</span>
                    <span className="font-bold text-slate-800">{selectedConsultation.tongue_diagnosis || selectedConsultation.digestion_stool || "-"}</span>
                  </div>
                </div>

                {selectedConsultation.tongue_tags && selectedConsultation.tongue_tags.length > 0 && (
                  <div className="p-3.5 bg-amber-50/50 rounded-2xl border border-amber-200">
                    <span className="text-[10px] font-bold text-amber-800 block mb-1.5">설진 태그</span>
                    <div className="flex flex-wrap gap-1">
                      {selectedConsultation.tongue_tags.map((t: string, i: number) => (
                        <span key={i} className="bg-white text-amber-900 border border-amber-300 px-2 py-0.5 rounded-lg text-[11px] font-extrabold shadow-2xs">
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {selectedConsultation.symptoms && (
                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                    <span className="text-[10px] font-bold text-slate-400 block mb-1">주호소</span>
                    <p className="font-bold text-slate-900 text-sm">{selectedConsultation.symptoms}</p>
                  </div>
                )}

                {selectedConsultation.symptom_detail && (
                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                    <span className="text-[10px] font-bold text-slate-400 block mb-1">증상 상세 내용</span>
                    <p className="font-medium text-slate-700 whitespace-pre-line leading-relaxed">{selectedConsultation.symptom_detail}</p>
                  </div>
                )}

                {selectedConsultation.prescription && (
                  <div className="p-4 bg-teal-50/70 rounded-2xl border border-teal-200">
                    <span className="text-[10px] font-bold text-teal-700 block mb-1">처방 내용</span>
                    <p className="font-extrabold text-teal-950 text-sm">{selectedConsultation.prescription}</p>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {selectedConsultation.consult_memo && (
                    <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                      <span className="text-[10px] font-bold text-slate-400 block mb-1">상담 코멘트</span>
                      <p className="font-medium text-slate-700 whitespace-pre-line leading-relaxed">{selectedConsultation.consult_memo}</p>
                    </div>
                  )}
                  {selectedConsultation.follow_up && (
                    <div className="p-4 bg-purple-50/60 rounded-2xl border border-purple-200">
                      <span className="text-[10px] font-bold text-purple-700 block mb-1">추후 관리 / 피드백 ({selectedConsultation.feedback_days || 0}일 뒤)</span>
                      <p className="font-medium text-purple-950 whitespace-pre-line leading-relaxed">{selectedConsultation.follow_up}</p>
                    </div>
                  )}
                </div>

                {selectedConsultation.display_image_urls && selectedConsultation.display_image_urls.length > 0 && (
                  <div className="pt-2">
                    <span className="text-[10px] font-bold text-slate-400 block mb-2">첨부 사진 ({selectedConsultation.display_image_urls.length}장)</span>
                    <div className="flex flex-row flex-wrap gap-2">
                      {selectedConsultation.display_image_urls.map((imgUrl: string, imgIdx: number) => (
                        <div
                          key={imgIdx}
                          className="relative w-20 h-20 border border-slate-200 rounded-xl overflow-hidden bg-white shadow-2xs cursor-pointer flex items-center justify-center group"
                          onClick={() => setPreviewImageUrl(imgUrl)}
                        >
                          <img src={imgUrl} className="max-w-full max-h-full object-contain group-hover:scale-105 transition rounded-lg" />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 수정 및 삭제 버튼 영역 */}
              <div className="pt-4 border-t flex justify-end gap-2">
                <Link
                  href={`/consultations?id=${selectedConsultation.id}`}
                  className="px-4 py-2 bg-slate-100 text-slate-700 font-bold rounded-xl text-xs hover:bg-slate-200 transition"
                >
                  기록 수정
                </Link>
                <button
                  onClick={() => handleDelete(selectedConsultation.id)}
                  className="px-4 py-2 bg-red-50 text-red-600 font-bold rounded-xl text-xs hover:bg-red-100 transition"
                >
                  기록 삭제
                </button>
              </div>

            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center text-slate-400 text-xs font-bold">
              좌측 목록에서 상담 기록을 선택해주세요.
            </div>
          )}
        </div>

      </div>

      {previewImageUrl && (
        <div onClick={() => setPreviewImageUrl(null)} className="fixed inset-0 z-[120] bg-slate-950/80 flex items-center justify-center p-4 cursor-pointer">
          <img src={previewImageUrl} className="max-w-full max-h-full object-contain rounded-lg shadow-2xl" onClick={(e) => e.stopPropagation()} />
          <button onClick={() => setPreviewImageUrl(null)} className="absolute top-4 right-4 text-white bg-slate-800 w-10 h-10 rounded-full font-bold">✕</button>
        </div>
      )}

    </div>
  );
}

export default function ConsultationHistoryPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-slate-400 font-bold">상담 기록 불러오는 중...</div>}>
      <ConsultationHistoryContent />
    </Suspense>
  );
}