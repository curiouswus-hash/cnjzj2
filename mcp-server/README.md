# 合同计算器 MCP 服务

在仓库根目录使用 Node.js 24 和 npm 安装开发依赖（`npm ci`），再运行 `npm run mcp`。服务通过标准输入输出等待 MCP 客户端连接，不监听网络端口，也不需要模型密钥。按 Ctrl+C 可停止手动启动的进程。

客户端可直接启动服务，下面的 cwd 请替换为本机仓库绝对路径。若客户端不支持 cwd，请从仓库根目录启动客户端，或将命令和脚本都改成绝对路径。Windows 客户端若不能执行 npx，可使用 npx.cmd。

```json
{
  "mcpServers": {
    "contract-calculators": {
      "command": "npx",
      "args": ["tsx", "mcp-server/index.ts"],
      "cwd": "D:/Users/Legion/Desktop/cnzjz国赛"
    }
  }
}
```

只需向工具提供计算参数，不必提交合同全文。运行 `npm run test:mcp` 会启动独立子进程，完成初始化、工具枚举、四项计算及错误输入检查，然后关闭连接。使用标准输入输出的客户端应直接执行上面的命令，避免 npm 的脚本横幅混入协议。使用 npm 启动时可用 `npm run --silent mcp`。

| 工具 | 输入示例 | 主要输出 |
| --- | --- | --- |
| calcProbationLimit | `{"contractType":"labor","contractTermMonths":12}` | maxMonths 为 2，可传 isOpenEnded 或 isTaskBased |
| calcServicePeriodPenalty | `{"trainingCost":30000,"serviceMonths":36,"servedMonths":12}` | maxPenalty 为 20000 元 |
| calcLateRentPenalty | `{"contractType":"lease","dailyRatePerTenThousand":3,"rent":1000,"days":30}` | penalty 为 9 元，annualizedRatePercent 为 10.95 |
| calcOvertimeReference | `{"monthlyWage":6000,"hours":10,"dayType":"workday"}` | amount 为 517.24 元 |

contractType 可选 labor、tripartite、internship、lease。MCP 独立调用默认 labor，租房应显式传 lease。审查流程始终使用当前合同类型。三方、实习及租房协议中的劳动规则计算仅作参照，不判定本协议责任。dayType 可选 workday、restday、holiday。金额单位为人民币元，年化率按单利折算。未提供专项培训费用时仅按无费用情形演算，需另行核实实际培训支出和合同性质。

## 依据与限制

试用期和服务期参照[劳动合同法](https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/bgt/art/2023/art_0abfdd261c03417b949df19d869add8d.html)第十九、二十二、二十五、八十三条。租金按合同约定计算，调整规则见[民法典](https://www.court.gov.cn/zixun/xiangqing/233181.html)第五百八十五条。

加班参考[劳动法](https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/bgt/art/2023/art_d9aa750028b14b99a776cb93726a360d.html)第四十四条及[人社部发〔2025〕2号](https://app.www.gov.cn/govdata/gov/202501/02/523227/article.html)。职业学校岗位实习请另核对[职业学校学生实习管理规定](https://www.moe.gov.cn/srcsite/A07/moe_737/s3876_qt/202201/t20220121_595529.html)第十七条。

请结合返回的 applicable、referenceOnly、law 和 notes 判断适用范围。计算不认定劳动关系、实际损失或条款效力，仅供参考，不构成法律意见。
