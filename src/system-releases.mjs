// Fontes: GitHub Releases e artefatos GitHub Actions aprovados por produto.
// Os 4 sistemas usam fontes verificadas no GitHub. Nenhum dos 63 Dev Kits é alterado.
// Os hashes são de bytes de instaladores; atualizar versão exige trocar fonte, tamanho e checksum.
export const SYSTEM_RELEASES=Object.freeze([
  {
    "id": "obra-windows",
    "offerId": "obra-na-mao",
    "platform": "Windows",
    "version": "2.1.30",
    "fileName": "Obra-na-Mao-Desktop-Setup-2.1.30.exe",
    "size": 126076260,
    "source": "github-release",
    "sourceUrl": "https://github.com/nutricionistaalmeidavh-spec/OBRANAMAOCOMERCIAL/releases/download/desktop-commercial-v2.1.30/Obra-na-Mao-Desktop-Setup-2.1.30.exe",
    "sha256": "663064d147b9f2f64db94513b9bdea11acc214fd323b877e5b1ae0d4e8cd04ac",
    "sourceCommit": "7a2b889556e485c8e9d4bbab4877cb737230d259",
    "outdated": false,
    "key": "releases/obra-na-mao-obra-windows-Obra-na-Mao-Desktop-Setup-2.1.30.exe",
    "sourceRepo": "nutricionistaalmeidavh-spec/OBRANAMAOCOMERCIAL"
  },
  {
    "id": "pdv-artisys-windows",
    "offerId": "pdv-artisys-restaurantes",
    "platform": "Windows 10/11",
    "version": "2.0.7",
    "fileName": "ArtiSys-PDV-2.0.7-x64-Setup.exe",
    "size": 98112202,
    "sha256": "5f3bdf6f71375aad4332b3b50435543a6e7706402985f9be90fa239ae8399eea",
    "outdated": false,
    "key": "releases/pdv-artisys-restaurantes-pdv-artisys-windows-ArtiSys-PDV-2.0.7-x64-Setup.exe",
    "source": "github-release",
    "sourceRepo": "nutricionistaalmeidavh-spec/PDV-ARTISYS",
    "sourceUrl": "https://github.com/nutricionistaalmeidavh-spec/PDV-ARTISYS/releases/download/v2.0.7/ArtiSys-PDV-2.0.7-x64-Setup.exe"
  },
  {
    "id": "pdv-artisys-mac-intel",
    "offerId": "pdv-artisys-restaurantes",
    "platform": "macOS Intel",
    "version": "2.0.1",
    "fileName": "ArtiSys-PDV-2.0.1-x64.dmg",
    "size": 122669376,
    "sha256": "c34076df9f55c6825372f10f2184739d3167bec3f21d898b2bd1543073e1bc90",
    "outdated": false,
    "key": "releases/pdv-artisys-restaurantes-pdv-artisys-mac-intel-ArtiSys-PDV-2.0.1-x64.dmg",
    "source": "github-actions",
    "sourceRepo": "nutricionistaalmeidavh-spec/PDV-ARTISYS",
    "sourceUrl": "https://github.com/nutricionistaalmeidavh-spec/PDV-ARTISYS/actions/runs/37938230759/artifacts/11619122261"
  },
  {
    "id": "pdv-artisys-mac-silicon",
    "offerId": "pdv-artisys-restaurantes",
    "platform": "macOS Apple Silicon",
    "version": "2.0.1",
    "fileName": "ArtiSys-PDV-2.0.1-arm64.dmg",
    "size": 117168262,
    "sha256": "17c218c46b47fd0cf0f318ea8011d0fc8fc328c7a989d70258ee90666e2994f2",
    "outdated": false,
    "key": "releases/pdv-artisys-restaurantes-pdv-artisys-mac-silicon-ArtiSys-PDV-2.0.1-arm64.dmg",
    "source": "github-actions",
    "sourceRepo": "nutricionistaalmeidavh-spec/PDV-ARTISYS",
    "sourceUrl": "https://github.com/nutricionistaalmeidavh-spec/PDV-ARTISYS/actions/runs/37938230759/artifacts/11619775854"
  },
  {
    "id": "pdv-nexus-win10",
    "offerId": "pdv-nexus",
    "platform": "Windows 10/11",
    "version": "2.0.1",
    "fileName": "PDV-Nexus-Setup-2.0.1.exe",
    "size": 94404666,
    "sha256": "b2f4427cbd950fbdeee99b36bc9a41527a45df5817cd98d48a63c6f340fc883d",
    "outdated": false,
    "key": "releases/pdv-nexus-pdv-nexus-win10-PDV-Nexus-Setup-2.0.1.exe",
    "source": "github-release",
    "sourceRepo": "nutricionistaalmeidavh-spec/PDVNexus",
    "sourceUrl": "https://github.com/nutricionistaalmeidavh-spec/PDVNexus/releases/download/pdv-v2.0.1/PDV-Nexus-Setup-2.0.1.exe"
  },
  {
    "id": "pdv-nexus-win8",
    "offerId": "pdv-nexus",
    "platform": "Windows 8",
    "version": "2.0.1",
    "fileName": "PDV-Nexus-Windows-8-32bit-Setup-2.0.1.exe",
    "size": 65377131,
    "sha256": "e348491d6ea56f00ac4f8c68b1f598102e303c412c0d71f204d93a29b965ba84",
    "outdated": false,
    "key": "releases/pdv-nexus-pdv-nexus-win8-PDV-Nexus-Windows-8-32bit-Setup-2.0.1.exe",
    "source": "github-release",
    "sourceRepo": "nutricionistaalmeidavh-spec/PDVNexus",
    "sourceUrl": "https://github.com/nutricionistaalmeidavh-spec/PDVNexus/releases/download/pdv-v2.0.1/PDV-Nexus-Windows-8-32bit-Setup-2.0.1.exe"
  },
  {
    "id": "pdv-nexus-win7",
    "offerId": "pdv-nexus",
    "platform": "Windows 7",
    "version": "2.0.1",
    "fileName": "PDV-Nexus-Windows-7-Setup-2.0.1.exe",
    "size": 69007542,
    "sha256": "173edb5bc698d1df17e1d93b995e5fe5b3ffb6a96fe18f95d946016267185c04",
    "outdated": false,
    "key": "releases/pdv-nexus-pdv-nexus-win7-PDV-Nexus-Windows-7-Setup-2.0.1.exe",
    "source": "github-release",
    "sourceRepo": "nutricionistaalmeidavh-spec/PDVNexus",
    "sourceUrl": "https://github.com/nutricionistaalmeidavh-spec/PDVNexus/releases/download/pdv-v2.0.1/PDV-Nexus-Windows-7-Setup-2.0.1.exe"
  },
  {
    "id": "financeiro-windows",
    "offerId": "artisys-sistema-financeiro",
    "platform": "Windows",
    "version": "0.1.0",
    "fileName": "ArtiSys-Financeiro-Setup-0.1.0.exe",
    "size": 116634624,
    "source": "github-actions",
    "sourceRepo": "nutricionistaalmeidavh-spec/sistemafinanceiro",
    "sourceUrl": "https://github.com/nutricionistaalmeidavh-spec/sistemafinanceiro/actions/runs/38002353963/artifacts/11649764002",
    "sha256": "3a198aaf0918f8c0e1348ed3f75eeeb3ea940eeaf85187f3bac3081fd192649b",
    "outdated": false,
    "key": "releases/artisys-sistema-financeiro-financeiro-windows-ArtiSys-Financeiro-Setup-0.1.0.exe"
  }
]);
export const SYSTEM_RELEASE_BY_ID=new Map(SYSTEM_RELEASES.map(x=>[x.id,x]));
export const RELEASE_PART_SIZE=8*1024*1024;
