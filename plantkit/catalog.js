// A repository may implement one component of a service. Its label names that component.
const categories = ['全部工具','蛋白质结构','基因与序列','功能注释','文献与笔记','可视化'];
const tools = [
  ['pdb','RCSB PDB',1,'查找蛋白质与复合物的实验结构和原始文献。','https://www.rcsb.org/','molstar/rcsb-molstar','三维查看器','晶体 结构库 数据库 受体 复合体 BAK1'],
  ['uniprot','UniProt',3,'查询蛋白质序列、功能注释、别名和文献证据。','https://www.uniprot.org/','ebi-uniprot/uniprot-rest-api','检索接口','蛋白数据库 功能 蛋白ID 拟南芥 BAK1'],
  ['afdb','AlphaFold DB',1,'浏览蛋白质的预测结构，查看各区域的置信度。','https://alphafold.ebi.ac.uk/','molstar/pdbe-molstar','三维查看器','AFDB 结构预测 模型 数据库'],
  ['pubmed','PubMed',4,'检索生命科学论文，查看摘要和相关研究。','https://pubmed.ncbi.nlm.nih.gov/',null,'','文献检索 医学 PMID DOI 期刊'],
  ['tair','TAIR',2,'按基因名或位点编号查询拟南芥基因信息。','https://www.arabidopsis.org/',null,'','Arabidopsis thaliana 拟南芥数据库 基因组 基因ID'],
  ['molstar','Mol* Viewer',5,'在浏览器中查看三维分子结构和电子密度图。','https://molstar.org/viewer/','molstar/molstar','查看器','molstar PDB 蛋白质结构 可视化'],
  ['paper','文献检索',4,'按课题组方向检索论文，复制引用或导出题录。',null,null,'','Europe PMC PubMed 检索 期刊 摘要 SCREW BAK1 生物固氮 胞外信号感知与传递 酶的结构与作用机制 徐曙彤 Shutong Xu DOI PMID'],
  ['structure','结构速查',1,'输入一个 PDB 编号，查看结构信息和三维模型入口。',null,null,'','PDB Molstar 结构检索 蛋白质'],
  ['notes','研究笔记',4,'按别名查找 Excel 笔记，对照文献证据，复制组会提纲。',null,null,'','表格 导入 xlsx 汇报 论文 别名'],
  ['emdb','EMDB',1,'查询冷冻电镜三维密度图及其关联结构。','https://www.ebi.ac.uk/emdb/',null,'','冷冻电子显微镜 cryo EM map'],
  ['foldseek','Foldseek',1,'查找空间折叠相似的蛋白质结构。','https://search.foldseek.com/','steineggerlab/foldseek','结构检索','结构比较 相似性检索'],
  ['interpro','InterPro',3,'查阅蛋白质家族、结构域和保守位点注释。','https://www.ebi.ac.uk/interpro/',null,'','domain 家族 功能 蛋白质结构域 Pfam'],
  ['gene','NCBI Datasets',2,'查找参考基因组、基因记录和注释版本。','https://www.ncbi.nlm.nih.gov/datasets/','ncbi/datasets','数据工具','NCBI Gene 物种 基因库 序列'],
  ['suba','SUBA',3,'核对拟南芥蛋白质的亚细胞定位证据。','https://suba.live/',null,'','定位 亚细胞 细胞器 Arabidopsis'],
  ['eplant','ePlant',5,'按组织和发育阶段查看拟南芥基因表达图。','https://bioanalyticresource.github.io/ePlant/','BioAnalyticResource/ePlant','可视化工具','表达量 基因 表达谱 eFP Arabidopsis'],
  ['icn3d','iCn3D',5,'联动查看蛋白质的三维结构与序列位置。','https://www.ncbi.nlm.nih.gov/Structure/icn3d/','ncbi/icn3d','查看器','NCBI PDB 结构图'],
  ['pymol','PyMOL',5,'在桌面端展示分子结构，制作论文和组会配图。','https://pymol.org/','schrodinger/pymol-open-source','开源版','桌面软件 安装 可视化 三维'],
  ['go','AmiGO 2',3,'查询 GO 术语及相关基因产物的注释证据。','https://amigo.geneontology.org/amigo','geneontology/amigo','术语浏览器','Gene Ontology 本体 分子功能 细胞组分'],
  ['rice','RAP-DB',2,'查看水稻参考基因组和基因位点注释。','https://rapdb.dna.naro.go.jp/',null,'','rice 水稻基因 Oryza'],
  ['legume','LegumeInfo',2,'浏览大豆、百脉根和蒺藜苜蓿等豆科基因组。','https://www.legumeinfo.org/',null,'','豆科植物 LIS 比较基因组'],
  ['plantreactome','Plant Reactome',3,'浏览植物代谢和信号通路，对照不同物种。','https://plantreactome.gramene.org/PathwayBrowser/','PlantReactome/PathwayBrowser','通路浏览器','通路图 代谢 信号转导'],
  ['openalex','OpenAlex',4,'按论文、作者或机构追踪学术成果和引用关系。','https://openalex.org/','ourresearch/openalex-gui','网页界面','引用 学术检索 引文'],
  ['zotero','Zotero',4,'在桌面端管理论文、标注全文并插入参考文献。','https://www.zotero.org/download/','zotero/zotero','桌面客户端','下载 安装 文献管理 PDF'],
  ['zotbib','ZoteroBib',4,'用 DOI、PMID 或标题生成不同格式的参考文献。','https://zbib.org/','zotero/zoterobib','网页工具','引用格式 bibliography 参考文献管理']
].map(([id,name,cat,desc,url,repo,part,keywords])=>({id,name,cat,desc,url,repo,part,keywords}));
