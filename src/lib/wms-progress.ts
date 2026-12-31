import type { NfItem, NotaFiscal, VolumeNF } from "@/types/wms";

export interface NfProgressStats {
  mode: "ITENS" | "VOLUMES";
  done: number;
  expected: number;
  pct: number;
  completed: boolean;
  unitLabel: string;
}

export function formatQtyCount(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(".", ",");
}

/**
 * Calcula progresso unificado (X de Y) de uma NF:
 * - Quando possui nf_itens (XML/API/Catálogo): prioriza contagem dos itens (qConferida / qCom),
 *   a menos que o conferente esteja bipando exclusivamente etiquetas de volume (Priority 1).
 * - Caso contrário, usa contagem de volumes (conferida / esperada).
 */
export function getNfProgressStats(
  nf: NotaFiscal,
  nfItems: NfItem[],
  nfVols: VolumeNF[]
): NfProgressStats {
  const activeItems = nfItems.filter((it) => it.ativo);
  const activeVols = nfVols.filter((v) => v.ativo);
  const volDone =
    activeVols.length > 0
      ? activeVols.filter((v) => v.conferidoEntrada).length
      : nf.quantidadeVolumesConferidaEntrada;
  const volExpected = Math.max(0, nf.quantidadeVolumesEsperada);

  if (activeItems.length > 0) {
    const totalItems = activeItems.reduce((sum, it) => sum + Math.max(0, it.qCom), 0);
    const doneItems = activeItems.reduce(
      (sum, it) => sum + Math.min(Math.max(0, it.qCom), Math.max(0, it.qConferida)),
      0
    );
    const anyItemChecked = activeItems.some((it) => it.qConferida > 0);
    const allItemsConferidos = activeItems.every((it) => it.status === "CONFERIDO");

    if (!anyItemChecked && volDone > 0 && volExpected > 0) {
      const pctVol = Math.min(100, Math.round((volDone / volExpected) * 100));
      return {
        mode: "VOLUMES",
        done: volDone,
        expected: volExpected,
        pct: pctVol,
        completed: volDone >= volExpected,
        unitLabel: volExpected === 1 ? "volume" : "volumes",
      };
    }

    const pctItem =
      totalItems > 0 ? Math.min(100, Math.round((doneItems / totalItems) * 100)) : 0;

    return {
      mode: "ITENS",
      done: Math.round(doneItems * 1000) / 1000,
      expected: Math.round(totalItems * 1000) / 1000,
      pct: pctItem,
      completed: allItemsConferidos,
      unitLabel: totalItems === 1 ? "item" : "itens",
    };
  }

  const pct =
    volExpected > 0 ? Math.min(100, Math.round((volDone / volExpected) * 100)) : 0;

  return {
    mode: "VOLUMES",
    done: volDone,
    expected: volExpected,
    pct,
    completed: volExpected > 0 && volDone >= volExpected,
    unitLabel: volExpected === 1 ? "volume" : "volumes",
  };
}
