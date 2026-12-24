/**
 * What counts as buying the same thing back. Each line holds the share classes of one company, the share classes of one
 * fund, funds that copy the same index, or funds that hold the same metal, coin or bonds.
 *
 * The law says "substantially identical" and the IRS has never said how far that goes for funds, so this takes the
 * careful side. The indexes come from the funds' own descriptions.
 */
const LINES = [
  // Companies
  "GOOGL GOOG",
  "BRK-B BRK-A BRKB BRKA",
  "FOXA FOX",
  "NWSA NWS",
  "UA UAA",
  "LEN LEN-B LENB",
  "HEI HEI-A HEIA",
  "BF-B BF-A BFB BFA",
  "Z ZG",
  // US stocks of every size
  "VTI VTSAX VTSMX VITSX VSMPX VSTSX",
  "FSKAX SWTSX",
  "ITOT BKTSX BASMX",
  "IWV VTHR VRTTX",
  "ONEQ FNCMX",
  // Large US companies
  "SPY VOO IVV SPYM SPLG VFIAX VFINX VFFSX VINIX VIIIX FXAIX FLCPX SWPPX PREIX WFSPX BSPAX BSPIX SVSPX USSPX NOSIX",
  "QQQ QQQM NASDX USNQX",
  "IWB VONE VRNIX",
  "VV VLCAX VLACX VLISX",
  "MGC VMCTX",
  "VUG VIGAX VIGRX VIGIX",
  "IWF VONG VRGWX FSPGX",
  "IVW SPYG VOOG VSPGX",
  "MGK VMGAX",
  "VTV VVIAX VIVAX VIVIX",
  "IWD VONV VRVIX FLCOX",
  "IVE SPYV VOOV VSPVX",
  "MGV VMVLX",
  "VYM VHYAX",
  "VIG VDADX",
  // Smaller US companies
  "IWM VTWO VRTIX FSSNX SWSSX",
  "IWN VTWV VRTVX",
  "IWO VTWG VRTGX",
  "SPSM IJR VIOO VSMSX",
  "IJS SLYV VIOV",
  "IJT SLYG VIOG",
  "VB VSMAX NAESX VSCIX VSCPX",
  "VBK VSGAX VISGX VSGIX",
  "VBR VSIAX VISVX VSIIX",
  "MDY IJH SPMD IVOO VSPMX",
  "IJJ IVOV MDYV",
  "IJK IVOG MDYG",
  "VO VIMAX VIMSX VMCIX VMCPX",
  "VOT VMGMX VMGIX",
  "VOE VMVAX VMVIX",
  "IWR FSMDX SWMCX",
  "VXF VEXAX VEXMX VIEIX VEMPX VSEMX",
  // One industry
  "VGT VITAX FTEC",
  "VHT VHCIX FHLC",
  "VFH VFAIX FNCL",
  "VDE VENAX FENY",
  "VCR VCDAX FDIS",
  "VDC VCSAX FSTA",
  "VIS VINAX",
  "VPU VUIAX FUTY",
  "VAW VMIAX FMAT",
  "VOX VTCAX FCOM",
  "VNQ VGSLX VGSIX VGSNX",
  // Other countries
  "VXUS VTIAX VGTSX VTSNX VTPSX VTISX",
  "IXUS FTIHX",
  "ACWX FSGGX",
  "VEU VFWAX VFWSX",
  "VEA VTMGX VDVIX VTMNX VDIPX",
  "EFA FSPSX SWISX",
  "VWO VEMAX VEIEX VEMIX VEMRX",
  "EEM FPADX",
  "VSS VFSAX VFSNX",
  "VGK VEUSX VEURX VESIX",
  "VPL VPADX VPACX VPKIX",
  "VYMI VIHAX",
  "VIGI VIAAX",
  "VNQI VGRLX VGRNX",
  "VT VTWAX VTWIX",
  // Bonds
  "SPAB AGG SCHZ SWAGX FXNAX",
  "BND VBTLX VBMFX VBTIX VBMPX",
  "SPTL VGLT VLGSX VLGIX SCHQ FNBGX",
  "SPTI VGIT VSIGX VIIGX SCHR",
  "SPTS VGSH VSBSX VSBIX SCHO",
  "BSV VBIRX VBISX VBITX VBIPX",
  "BIV VBILX VBIIX VBIMX VBIUX",
  "BLV VBLAX VBLLX VBLIX",
  "VCSH VSCSX VSTBX",
  "VCIT VICSX VICBX",
  "VCLT VLTCX VLCIX",
  "VMBS VMBSX VMBIX",
  "VTEB VTEAX",
  "SCHP SWRSX FIPDX TIP SPIP",
  "VTIP VTAPX VTIPX VTSPX STIP",
  "BNDX VTABX VTIBX VTIFX",
  // Gold and bitcoin
  "GLD GLDM IAU IAUM SGOL",
  "IBIT FBTC GBTC BITB ARKB HODL",
];

/** How many tickers that is. */
export const KNOWN = LINES.join(" ").split(" ").length;

const FIRST = new Map(LINES.flatMap((line) => {
  const [first, ...others] = line.split(" ");
  return others.map((ticker) => [ticker, first] as const);
}));

/** Two tickers with the same answer count as the same thing. */
export const groupOf = (ticker: string): string => FIRST.get(ticker) ?? ticker;
