# Changelog

## [0.31.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.30.0...grafana-echarts-renderer/v0.31.0) (2026-12-29)


### 🎉 Features

* **candlestick:** field mapping for open, high, low, close and volume ([#1250](https://github.com/grafana/dataviz/issues/1250)) ([af88577](https://github.com/grafana/dataviz/commit/af88577058d3219960ee7eeb124f84cdb67c341a))
* **cartesian:** add presets for the time series chart and the bar chart ([#1266](https://github.com/grafana/dataviz/issues/1266)) ([afb30c9](https://github.com/grafana/dataviz/commit/afb30c9aa462498514d2880ec65611cde85f6c65))
* **cartesian:** exemplars like core Time series ([#1253](https://github.com/grafana/dataviz/issues/1253)) ([1980471](https://github.com/grafana/dataviz/commit/19804714d8b017c8f122828437694b99c0434ffc))
* **cartesian:** keep core Bar chart options on a change to Cartesian ([#1247](https://github.com/grafana/dataviz/issues/1247)) ([e83ccfa](https://github.com/grafana/dataviz/commit/e83ccfad19a1bd19c31f3525a7a8d66d1ba9920c))
* **cartesian:** Series mapping Auto and Manual for scatter series ([#1251](https://github.com/grafana/dataviz/issues/1251)) ([c241fd1](https://github.com/grafana/dataviz/commit/c241fd1ab73158e23fc4cce0809ba868461b35b0))


### 🐛 Bug Fixes

* **echarts:** pick new axis ticks when a panel is resized ([#1252](https://github.com/grafana/dataviz/issues/1252)) ([4c3e8f8](https://github.com/grafana/dataviz/commit/4c3e8f81604b30400d301660dfb4d34dc62709f4))

## [0.30.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.29.0...grafana-echarts-renderer/v0.30.0) (2026-12-29)


### 🎉 Features

* **candlestick:** join several input frames as core does ([#1062](https://github.com/grafana/dataviz/issues/1062)) ([303d1b6](https://github.com/grafana/dataviz/commit/303d1b6bb718e823ef38a16521f9cfff2ef5d5c2))
* **cartesian:** annotation clustering option, as core Time series ([#1063](https://github.com/grafana/dataviz/issues/1063)) ([70b3f06](https://github.com/grafana/dataviz/commit/70b3f06b220a31886135eebe1ac0ddd20314c7bc))
* **cartesian:** number x axis for scatter series ([#1082](https://github.com/grafana/dataviz/issues/1082)) ([fb0db3b](https://github.com/grafana/dataviz/commit/fb0db3be4bccabc2f8764a1cb72e6addd2f0259c))
* **cartesian:** show mode and point style for scatter series on a number x axis ([#1190](https://github.com/grafana/dataviz/issues/1190)) ([01f2c2d](https://github.com/grafana/dataviz/commit/01f2c2dc8f454f04592f3b0fbffc80a7636bf24a))
* **cartesian:** xy chart tooltip for scatter points ([#1134](https://github.com/grafana/dataviz/issues/1134)) ([05afe43](https://github.com/grafana/dataviz/commit/05afe435b5b0dca6c09be845db6a5b3191747cf7))
* **echarts:** attach the panel spec to each panel release ([#1242](https://github.com/grafana/dataviz/issues/1242)) ([d7e4480](https://github.com/grafana/dataviz/commit/d7e44808143be3d5932ad1467fda6ad95804fba1))
* **echarts:** data outside time range message like core ([#1144](https://github.com/grafana/dataviz/issues/1144)) ([b5de741](https://github.com/grafana/dataviz/commit/b5de741ebd8c7c342d5f740d6b68ed353862ef3e))
* **echarts:** generate the panel spec of each ECharts panel ([#1202](https://github.com/grafana/dataviz/issues/1202)) ([cb20e6b](https://github.com/grafana/dataviz/commit/cb20e6b097b7e08224445fd86a28c9788dfd7479))
* **echarts:** generate the panel spec of the stat panel from its options builder ([#1180](https://github.com/grafana/dataviz/issues/1180)) ([3f5c43a](https://github.com/grafana/dataviz/commit/3f5c43a15e1f8f0b75ea5da7daa9078c7343cf81))
* **echarts:** highlight the hovered series in the other panels ([#1132](https://github.com/grafana/dataviz/issues/1132)) ([b5d4cfb](https://github.com/grafana/dataviz/commit/b5d4cfb743a5720aaac0eaae2b3d764a3d0c406c))
* **geo:** fixed text label of the route layer ([#1098](https://github.com/grafana/dataviz/issues/1098)) ([f057a45](https://github.com/grafana/dataviz/commit/f057a45fb963e3974610b2800d455f15fa9a657a))
* **geo:** tooltip of the heatmap layer ([#1093](https://github.com/grafana/dataviz/issues/1093)) ([d7c4eaa](https://github.com/grafana/dataviz/commit/d7c4eaa5436db66108a0815f67c4cb68832687b7))
* **heatmap:** add annotation clustering like core ([#1177](https://github.com/grafana/dataviz/issues/1177)) ([7a782a7](https://github.com/grafana/dataviz/commit/7a782a7fd3c20e89c455c5990a2c1928bef35050))
* **heatmap:** add Y axis placement, width and label like core ([#1127](https://github.com/grafana/dataviz/issues/1127)) ([a423728](https://github.com/grafana/dataviz/commit/a423728e31cb885f9ea6f0d35cb83ff1571b1ae3))
* **heatmap:** color scale handles for core schemes ([#1130](https://github.com/grafana/dataviz/issues/1130)) ([79748d7](https://github.com/grafana/dataviz/commit/79748d72e6342c86a3c40fd6090ebb4dedf0000e))
* **heatmap:** histogram and color scale in the tooltip ([#1128](https://github.com/grafana/dataviz/issues/1128)) ([a4ba67d](https://github.com/grafana/dataviz/commit/a4ba67d5356fca8eae80e963dae7c2fd63ffb486))
* **heatmap:** y and xy drag selection like core ([316953e](https://github.com/grafana/dataviz/commit/316953ea7979b53e129df41dc3795164d2ad4594))
* **hierarchy:** flame graph direction option ([#1151](https://github.com/grafana/dataviz/issues/1151)) ([965c72a](https://github.com/grafana/dataviz/commit/965c72ae2fe6f76c4ab6a8729a3f85f6cc463c1f))
* **hierarchy:** flame graph symbol label and text align options ([#1153](https://github.com/grafana/dataviz/issues/1153)) ([0182a4d](https://github.com/grafana/dataviz/commit/0182a4d9c7f3b938a048cb41def1f3b45542040b))
* **hierarchy:** suggest the flame graph first for profiles ([#1155](https://github.com/grafana/dataviz/issues/1155)) ([98f4361](https://github.com/grafana/dataviz/commit/98f43610748c03a90cd7c514d0da0a4e3857f6cd))
* **multivariate:** color the rows by the value of one field ([#1097](https://github.com/grafana/dataviz/issues/1097)) ([98bc362](https://github.com/grafana/dataviz/commit/98bc362613ddf10fd9110123605fdfcab828c7f8))
* **multivariate:** highlight one row on hover and on legend hover ([#1094](https://github.com/grafana/dataviz/issues/1094)) ([ff4f571](https://github.com/grafana/dataviz/commit/ff4f571a34812037b99fd2200910166322565b94))
* **multivariate:** reverse one axis of a parallel chart ([#1096](https://github.com/grafana/dataviz/issues/1096)) ([fafc716](https://github.com/grafana/dataviz/commit/fafc716ef4a64faa07d4b33907c81bcbfc2be182))
* **multivariate:** tick labels on the radar axes ([#1095](https://github.com/grafana/dataviz/issues/1095)) ([7967fa8](https://github.com/grafana/dataviz/commit/7967fa8c994537cacf6a009e748aa0de92921dda))
* **relations:** let a dashboard turn off filters on a derived node by name ([b389060](https://github.com/grafana/dataviz/commit/b3890602f9c3f06a8ac022c6fb3171510f1ed9a2))
* **renderer:** build shared and standalone npm entry points ([#1200](https://github.com/grafana/dataviz/issues/1200)) ([0a3b10c](https://github.com/grafana/dataviz/commit/0a3b10c9b07103cfddb15cb279b3d9107aaf121c))
* **renderer:** update viz-contract to 1.40.0 and convert heatmap targets with no format ([#1092](https://github.com/grafana/dataviz/issues/1092)) ([fa6c1dc](https://github.com/grafana/dataviz/commit/fa6c1dcafd46f177fff7e71ba0c211ac84327262))


### 🐛 Bug Fixes

* **cartesian:** count the annotation lanes in the x-axis pan band ([#1125](https://github.com/grafana/dataviz/issues/1125)) ([432b1e1](https://github.com/grafana/dataviz/commit/432b1e16a8af1bcb7fe8917965b9b5fd45cc3845))
* **cartesian:** keep other bars in 100% stacking when a value is NaN ([#1205](https://github.com/grafana/dataviz/issues/1205)) ([4500105](https://github.com/grafana/dataviz/commit/4500105343d4d711a8742feac7c776c24a58635d))
* **cartesian:** take the bar band from the X values on a number x axis ([#1209](https://github.com/grafana/dataviz/issues/1209)) ([9ca2e91](https://github.com/grafana/dataviz/commit/9ca2e910ad5b6b4fcac01113df367902d3cf6513))
* **deps:** upgrade Grafana to 13.4.1 and use the upstream time range selector ([#1163](https://github.com/grafana/dataviz/issues/1163)) ([1b43e52](https://github.com/grafana/dataviz/commit/1b43e52413d0c1c34824a34396ee63f41d53c2df))
* **echarts:** draw threshold lines below the bars, as core ([#1176](https://github.com/grafana/dataviz/issues/1176)) ([de46675](https://github.com/grafana/dataviz/commit/de466751c4fe715ae1606fdc7492702f4054e258))
* **echarts:** ignore undrawn NaN bar labels when sizing bar value labels ([#1129](https://github.com/grafana/dataviz/issues/1129)) ([37cb9ee](https://github.com/grafana/dataviz/commit/37cb9eebdaedf43a20683061db27194e4885b19c))
* **echarts:** keep the shared crosshair while the pointer is on a core panel ([7cbf967](https://github.com/grafana/dataviz/commit/7cbf96760ae03d2e20c8f3dffb71dbd52025efd7))
* **echarts:** patch zrender so labels like __proto__ do not change Object.prototype ([#1167](https://github.com/grafana/dataviz/issues/1167)) ([9bd11d2](https://github.com/grafana/dataviz/commit/9bd11d202e9d93115f475854f2eec1a1ba0b8af8))
* **heatmap:** keep the top bucket label when labels overlap ([ce747ed](https://github.com/grafana/dataviz/commit/ce747ed07ba779c6bd78cd9a20399118adb19bf3))
* **hierarchy:** keep sunburst labels inside their arcs ([b0ced00](https://github.com/grafana/dataviz/commit/b0ced009b2f65c4205169806e47474b12c029e08))
* **piechart:** give slices with equal values their own colors ([#1206](https://github.com/grafana/dataviz/issues/1206)) ([47b14e2](https://github.com/grafana/dataviz/commit/47b14e22e7b1cf6ecb1bc8ea7e143e2efad2d1f2))
* **renderer:** list only the field options that the histogram chart reads ([#1191](https://github.com/grafana/dataviz/issues/1191)) ([658e421](https://github.com/grafana/dataviz/commit/658e421e930af0c19ab97da5d209d3af37e51ab3))
* **security/low/plugins/packages/@plugins/grafana-echarts:** update dependency esbuild to v0.28.1 [security] ([46bb969](https://github.com/grafana/dataviz/commit/46bb969fed2f73867bd4ee41ea5551c058895021))
* **timeline:** show the state under the pointer in the All tooltip ([#1109](https://github.com/grafana/dataviz/issues/1109)) ([82c77df](https://github.com/grafana/dataviz/commit/82c77df6be321d92f4987817d0ef7541ebb23b3d))

## [0.29.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.28.0...grafana-echarts-renderer/v0.29.0) (2026-12-18)


### 🎉 Features

* **boxplot:** calculate the five values from raw values ([#1000](https://github.com/grafana/dataviz/issues/1000)) ([4e28d6c](https://github.com/grafana/dataviz/commit/4e28d6ca7808517e12c5582b5fabb5d43f682be4))
* **boxplot:** outlier points and a mean marker ([#1069](https://github.com/grafana/dataviz/issues/1069)) ([98a2be9](https://github.com/grafana/dataviz/commit/98a2be9170d0f5a55f7fcd975667fe84258717ae))
* **echarts:** add the Group width option to the cartesian panel ([#973](https://github.com/grafana/dataviz/issues/973)) ([fdf65ba](https://github.com/grafana/dataviz/commit/fdf65baedc3791e8eb112fa6f9ee0c7bf9934494))
* **echarts:** add the X Axis field picker to the cartesian bar panel ([#966](https://github.com/grafana/dataviz/issues/966)) ([369e35a](https://github.com/grafana/dataviz/commit/369e35af0f5fd2d7a7ab1e8638667792be8f340e))
* **echarts:** align the plots of the panels in a dashboard column ([#998](https://github.com/grafana/dataviz/issues/998)) ([07b96c5](https://github.com/grafana/dataviz/commit/07b96c5600ed05be0b806d3bb8cc5b38e9a7958d))
* **echarts:** horizontal line for the shared crosshair ([eb431a0](https://github.com/grafana/dataviz/commit/eb431a0cf3342461a3bf7256b95887aeafb9aba7))
* **echarts:** horizontal line of the shared crosshair ([0b9dd8c](https://github.com/grafana/dataviz/commit/0b9dd8c1d305e173801c2eb9bc637741f67d2515))
* **echarts:** pan a y axis with a drag of its labels ([#994](https://github.com/grafana/dataviz/issues/994)) ([d940708](https://github.com/grafana/dataviz/commit/d940708ed5eae5799ffa6da32817a8fa928f90d2))
* **echarts:** shared crosshair and shared tooltip between panels ([#893](https://github.com/grafana/dataviz/issues/893)) ([b199751](https://github.com/grafana/dataviz/commit/b19975185ab55d411d74aaa205be9d1a1c5f215d))
* **echarts:** shared crosshair for State timeline, Status history and Stream ([6e90de7](https://github.com/grafana/dataviz/commit/6e90de73fc5d60fac87704e35c00be5c48e48dcb))
* **echarts:** shared crosshair for State timeline, Status history and Stream ([3992c4b](https://github.com/grafana/dataviz/commit/3992c4bb7e0999ea7a8df98a694751e3ff25a3ca))
* **heatmap:** exemplars like core Heatmap ([4399b15](https://github.com/grafana/dataviz/commit/4399b156c3a0c72f2a9f94b09741b205ade2b11c))
* **histogram:** draw Gradient mode Scheme on the count axis ([#1060](https://github.com/grafana/dataviz/issues/1060)) ([3d45583](https://github.com/grafana/dataviz/commit/3d4558362f59781b7fc488383e7cbdf2ecf5e9ec))
* **renderer:** write the presets of each chart to chart-options.json ([e37fbee](https://github.com/grafana/dataviz/commit/e37fbee9b7cea9ffe7c1215af34253ff6fac6ac3))
* **renderer:** write the presets of each chart to chart-options.json ([#748](https://github.com/grafana/dataviz/issues/748)) ([e45f041](https://github.com/grafana/dataviz/commit/e45f04176845d8277aa013ed570e9b8a2fd868d7))
* **timeline:** page size option (pagination) for State timeline and Status history ([#1070](https://github.com/grafana/dataviz/issues/1070)) ([e91c32a](https://github.com/grafana/dataviz/commit/e91c32a0331bcfc2a82cd4682b3ec8e3eb1151ac))


### 🐛 Bug Fixes

* **cursor-sync:** clear the pointer after a touch ends ([#1077](https://github.com/grafana/dataviz/issues/1077)) ([4f215a1](https://github.com/grafana/dataviz/commit/4f215a12d304ff5fec38640ff7bdf39ed8ef010b))
* **echarts:** hold the synced line only while core is locked ([dba2c72](https://github.com/grafana/dataviz/commit/dba2c72a5ffbe871fea8c064224ba60ee99fa8b9))
* **heatmap:** ignore Y min and max on bucket rows ([570546f](https://github.com/grafana/dataviz/commit/570546f5c50df283e71e9750f58291409778f06c))
* **heatmap:** ignore Y min and max on bucket rows ([abe32a4](https://github.com/grafana/dataviz/commit/abe32a4c8f66cb050005d49d1434e31b6b6ebe8b))
* **heatmap:** keep the bucket row options off the Y axis range ([430f81d](https://github.com/grafana/dataviz/commit/430f81ddf3262dc40f596c7b30a8843442a04791))
* **histogram:** keep the interval ticks for large x values, and add a canvas test for a bucket offset ([b7924aa](https://github.com/grafana/dataviz/commit/b7924aaa2755fd4655bfc805ac1d495850bad895))
* **histogram:** pad the count axis above the highest bar, as core ([#1061](https://github.com/grafana/dataviz/issues/1061)) ([10a1f54](https://github.com/grafana/dataviz/commit/10a1f543d3a6c274cde2b9ba4255b65af796b76f))
* **histogram:** x ticks on multiples of the bucket size with a bucket offset ([fccb062](https://github.com/grafana/dataviz/commit/fccb062c6e8a364cf54e537275c952e16dc34467))
* **histogram:** x ticks on multiples of the bucket size with a bucket offset ([#1002](https://github.com/grafana/dataviz/issues/1002)) ([b10cc06](https://github.com/grafana/dataviz/commit/b10cc06d461b8569a10aea5d206a26909caf7863))
* **legend:** draw a right legend inline when it moves below the plot ([#1075](https://github.com/grafana/dataviz/issues/1075)) ([16807c7](https://github.com/grafana/dataviz/commit/16807c767e48111547cb3f84442c75ef8869549e))
* **packaging:** keep the renderer off @grafana/ui 13.4 ([7d36519](https://github.com/grafana/dataviz/commit/7d365192ee21850dc55b2eeee108efa2aa7d0a7c))
* **packaging:** keep the table off @grafana/ui 13.4 ([48177e1](https://github.com/grafana/dataviz/commit/48177e1fa6588dcd1d2a847a1429820381bb4bbe))
* **packaging:** stop the peer ranges accepting @grafana/ui 13.4 ([4d959cf](https://github.com/grafana/dataviz/commit/4d959cf208717966c1affcb5e4643bd43f995afb))
* **renderer:** leave out a preset that needs a hidden option, and test the preset guards ([#748](https://github.com/grafana/dataviz/issues/748)) ([a76ea05](https://github.com/grafana/dataviz/commit/a76ea05211d85ac668b41bfda93569964814e827))
* **renderer:** read the peer ranges with semver.satisfies ([112b2d9](https://github.com/grafana/dataviz/commit/112b2d9aec679cda51f2254d121da52fb0baccd4))
* **stream:** resolve theme river tooltip from pointer time ([be7ae49](https://github.com/grafana/dataviz/commit/be7ae49e2afdfa97c81b0b14855211476eeb8bda))
* **stream:** resolve theme river tooltip from pointer time ([73f2aa0](https://github.com/grafana/dataviz/commit/73f2aa0ff954754bc903d54e1d549527801c0c1a)), closes [#969](https://github.com/grafana/dataviz/issues/969)

## [0.28.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.27.0...grafana-echarts-renderer/v0.28.0) (2026-12-16)


### 🎉 Features

* **echarts:** Hide in area legend and tooltip toggles on pie, radar, stream, hierarchy and multi-value charts ([#909](https://github.com/grafana/dataviz/issues/909)) ([ce4d59b](https://github.com/grafana/dataviz/commit/ce4d59b9c5e5d75dda1edc0c73be9c7c493edd28))
* **echarts:** publish any image for PR descriptions, comments and reviews ([#972](https://github.com/grafana/dataviz/issues/972)) ([4644c7c](https://github.com/grafana/dataviz/commit/4644c7c0934b9b2c7e12576fb8a64f913afd55ea))
* **hierarchy:** flame graph chart type ([#856](https://github.com/grafana/dataviz/issues/856)) ([2e58a4b](https://github.com/grafana/dataviz/commit/2e58a4bb8f29fc4d8f25997f25e9028aa74a45d1))


### 🐛 Bug Fixes

* **echarts:** apply soft limits after centered zero on a cartesian value axis ([#965](https://github.com/grafana/dataviz/issues/965)) ([200d262](https://github.com/grafana/dataviz/commit/200d2627e1c9ce0eebc466334a2ee9665229651b))
* **echarts:** draw Show thresholds for each y axis, with the core percentage range and line style ([#986](https://github.com/grafana/dataviz/issues/986)) ([8dc2be8](https://github.com/grafana/dataviz/commit/8dc2be8fb8343354dc5a711051dd33e7d3d1b75b))
* **echarts:** give a Right field its own axis in the cartesian panel ([#933](https://github.com/grafana/dataviz/issues/933)) ([b6f6dd0](https://github.com/grafana/dataviz/commit/b6f6dd02781221073fca5d1bbf8f2e13abce0445))
* **echarts:** keep a series with the Hide in area Legend toggle drawn after a legend click ([#987](https://github.com/grafana/dataviz/issues/987)) ([1535d06](https://github.com/grafana/dataviz/commit/1535d06352a3dcad12e702f3772803f2d8cdbaf7))
* **echarts:** no (right y-axis) legend text on the shared percent axis ([#985](https://github.com/grafana/dataviz/issues/985)) ([7891d3d](https://github.com/grafana/dataviz/commit/7891d3daecbd1e4523ef5f8acfc3c9acc84baea6))
* **echarts:** redraw a panel when the document loads a font ([#982](https://github.com/grafana/dataviz/issues/982)) ([4fe3415](https://github.com/grafana/dataviz/commit/4fe3415176260004d079b4838f0237f2a198f5bd))
* **multivariate:** keep radar axis names inside a narrow panel ([#984](https://github.com/grafana/dataviz/issues/984)) ([e696f1c](https://github.com/grafana/dataviz/commit/e696f1cb0f19ac55b9c2320debd8690b1db37fa5))
* **relations:** accept pre-release Grafana builds in grafanaDependency ([#988](https://github.com/grafana/dataviz/issues/988)) ([f2c57a8](https://github.com/grafana/dataviz/commit/f2c57a88ac6ffcee533c4346689cf131b0b43054))
* **renderer:** keep the scroll position in toImage ([#976](https://github.com/grafana/dataviz/issues/976)) ([09f270c](https://github.com/grafana/dataviz/commit/09f270c38a483b0001d7f49923f25ebcf1cc73e8))

## [0.27.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.26.0...grafana-echarts-renderer/v0.27.0) (2026-12-16)


### 🎉 Features

* **echarts:** add the Constant transform to the cartesian panel ([#902](https://github.com/grafana/dataviz/issues/902)) ([d478aab](https://github.com/grafana/dataviz/commit/d478aab0923736e822cd7f35dd2f5ea4493e5a29))
* **echarts:** add the per-field Show values switch to the cartesian panel ([#905](https://github.com/grafana/dataviz/issues/905)) ([9d28c31](https://github.com/grafana/dataviz/commit/9d28c31d04bd7f55720792853a6476853a5ac75c))
* **echarts:** add the series visibility filter to the cartesian legend ([#908](https://github.com/grafana/dataviz/issues/908)) ([cab9047](https://github.com/grafana/dataviz/commit/cab904736b48b69c9dbe2eca3f362351444364c5))
* **echarts:** draw Gradient mode Scheme on cartesian line series ([#914](https://github.com/grafana/dataviz/issues/914)) ([9454be4](https://github.com/grafana/dataviz/commit/9454be4ee3f637ee9af7df9040ba66dc628df25f))
* **echarts:** edit and delete an annotation from the cartesian panel ([#907](https://github.com/grafana/dataviz/issues/907)) ([7742883](https://github.com/grafana/dataviz/commit/7742883228617aeec2561105ec6de653db39d76a))
* **echarts:** per-field bar width factor in the cartesian panel ([#906](https://github.com/grafana/dataviz/issues/906)) ([09cf6f1](https://github.com/grafana/dataviz/commit/09cf6f16ea89bd188eb69b9bb1f5f08dd76e970f))
* **echarts:** publish canvas snapshot PNGs to a shots branch for PR descriptions ([#921](https://github.com/grafana/dataviz/issues/921)) ([ce17c33](https://github.com/grafana/dataviz/commit/ce17c3370c902b315efb6d5511f9a91e376fc08b))
* **multivariate:** presets supplier for radar and parallel ([#862](https://github.com/grafana/dataviz/issues/862)) ([777d6f1](https://github.com/grafana/dataviz/commit/777d6f129a90b08ff65b5e72d0e95bbb195dddd0))
* **relations:** show field options for the active color scheme and layout ([13a274b](https://github.com/grafana/dataviz/commit/13a274bb1459c6ed2cd0b81a1f1f003c0e45e0c0))
* **renderer:** show the toolbarEnd element of the App after the time controls ([8d3fc15](https://github.com/grafana/dataviz/commit/8d3fc15a9a5921d50fa15edc32c6c0de7cb2908c))
* **renderer:** show the toolbarEnd element of the App after the time controls ([97968fa](https://github.com/grafana/dataviz/commit/97968fa0dd4113f029b995ffd4363dbfd2571db2))


### 🐛 Bug Fixes

* **echarts:** show no Single tooltip on a stacked point with no field value ([#917](https://github.com/grafana/dataviz/issues/917)) ([88b8a11](https://github.com/grafana/dataviz/commit/88b8a117c0d1a8219061ec1785d19ff52b682a53))
* **heatmap:** give each one-field frame its own row ([#799](https://github.com/grafana/dataviz/issues/799)) ([e86636e](https://github.com/grafana/dataviz/commit/e86636e10c2f4bc0aca631778cf2fa113a73af69))
* **relations:** give a legend hover the same label highlight as a node hover ([#775](https://github.com/grafana/dataviz/issues/775)) ([c9f4263](https://github.com/grafana/dataviz/commit/c9f42635dff14c6113736e9f005ef4cbb25d922b))
* render cumulative Prometheus buckets as disjoint heatmap rows ([2444fde](https://github.com/grafana/dataviz/commit/2444fde360c9b5fac1d7f8499f21cd06247664c8))
* **renderer:** convert cumulative buckets per heatmap target ([2358249](https://github.com/grafana/dataviz/commit/23582498545c3deeb25634672c8463bb381dd82b))
* **renderer:** let the refresh message give up width with toolbarEnd ([49f8929](https://github.com/grafana/dataviz/commit/49f89299c990a1ad6c833b8fd656244685ad5ca6))
* **renderer:** let toolbarEnd give up width after toolbarStart, and refuse a nested toolbarEnd ([32247e0](https://github.com/grafana/dataviz/commit/32247e0cd12879031ed27e5b936c06b451937e03))
* **renderer:** preserve heatmap filter threshold for histogram buckets ([742bede](https://github.com/grafana/dataviz/commit/742bede92b2f72449d1b293b9de07ce196a9e5eb))
* **renderer:** read histogram query metadata from the first frame ([3834ff8](https://github.com/grafana/dataviz/commit/3834ff8ad517b45d9e7922ba0c9aa6bda9066e3b))
* **renderer:** recognize aggregated classic histogram rates ([b40c184](https://github.com/grafana/dataviz/commit/b40c184338d4a580ee4a278a5067ac335a2266ac))
* **renderer:** render classic Prometheus histogram rates as disjoint heatmap rows ([5e197d2](https://github.com/grafana/dataviz/commit/5e197d20e7ad448a9aa93558d67a6b87c3bf8f56))

## [0.26.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.25.0...grafana-echarts-renderer/v0.26.0) (2026-12-15)


### 🎉 Features

* **echarts:** add Disconnect values to the cartesian panel ([#848](https://github.com/grafana/dataviz/issues/848)) ([fb44f2b](https://github.com/grafana/dataviz/commit/fb44f2b6fbf8305454663034ef486ce8603b768a))
* **echarts:** draw a true symlog axis in the cartesian panel ([#849](https://github.com/grafana/dataviz/issues/849)) ([b164399](https://github.com/grafana/dataviz/commit/b16439969c5e91bfaafb0193dcd06b3cb0510196))
* **hierarchy:** reduce each series with the standard Value options, default Last ([#721](https://github.com/grafana/dataviz/issues/721)) ([#757](https://github.com/grafana/dataviz/issues/757)) ([c3422ca](https://github.com/grafana/dataviz/commit/c3422cae1ca8d0db53d8f3962d7b678056a2ce62))
* **notices:** send chart notices to PanelContext.notices ([#855](https://github.com/grafana/dataviz/issues/855)) ([c17593c](https://github.com/grafana/dataviz/commit/c17593c4b7bfb7916a64c809dabfbb987f93c6ab))
* **renderer:** add the six TableNG icons to icons.json ([#851](https://github.com/grafana/dataviz/issues/851)) ([b1ea3bf](https://github.com/grafana/dataviz/commit/b1ea3bf543f678b29ce12e87589513ae2f664706))
* **renderer:** give a chart report with toReport (contract 1.31.0) ([8d7f1be](https://github.com/grafana/dataviz/commit/8d7f1beefcbe6e9839c082832d1e09e5d1497683))
* **renderer:** give a chart report with toReport (contract 1.31.0) ([413fb68](https://github.com/grafana/dataviz/commit/413fb68dd65ac15ea65d1dc66ca53ad043d50573))
* **stat:** keyboard focus, browser tooltips and screen reader text on each cell ([#836](https://github.com/grafana/dataviz/issues/836)) ([e0c89c3](https://github.com/grafana/dataviz/commit/e0c89c3b169d8ec0cac298aee31562ded8833da1))
* **stat:** suggestion cards for text tables and for one value for each row ([#834](https://github.com/grafana/dataviz/issues/834)) ([46f0bf7](https://github.com/grafana/dataviz/commit/46f0bf71a224745eb947ef4f602f7048ee256fea))


### 🐛 Bug Fixes

* **boxplot:** use the series color for whiskers, median and tooltip chips ([#846](https://github.com/grafana/dataviz/issues/846)) ([3b5b952](https://github.com/grafana/dataviz/commit/3b5b9523ce85a6eb988d585b73ca6f47cb3a5eee))
* **echarts:** keep suggestion options in panel change handlers ([#838](https://github.com/grafana/dataviz/issues/838)) ([ba9b90a](https://github.com/grafana/dataviz/commit/ba9b90a522bb423d8fcb062d0f8682254ef90b32))
* **echarts:** keep the top-level color on deep sunburst rings ([#841](https://github.com/grafana/dataviz/issues/841)) ([d15d80d](https://github.com/grafana/dataviz/commit/d15d80ddb75ad121563ef00b3d7b65a8b5311495))
* **hierarchy:** name the treemap root and hide the top-level breadcrumb ([#854](https://github.com/grafana/dataviz/issues/854)) ([92d837f](https://github.com/grafana/dataviz/commit/92d837ffde19bea7ba770b87f241cc17a6df7c7c))
* **hierarchy:** use contrast label colors on treemap tiles ([#844](https://github.com/grafana/dataviz/issues/844)) ([f163284](https://github.com/grafana/dataviz/commit/f1632848fe6a54d26d0babda332671917de074a3))
* **histogram:** hide the field overrides that the histogram does not read ([#768](https://github.com/grafana/dataviz/issues/768)) ([d698e1b](https://github.com/grafana/dataviz/commit/d698e1b31d8b6bdf301448bd0592a911d84e44d2))
* **multivariate:** theme the radar web and remove the bands ([#892](https://github.com/grafana/dataviz/issues/892)) ([d202c2b](https://github.com/grafana/dataviz/commit/d202c2b4b9fb90aea0322b4d612f1a632379cd10))
* **pie:** resolve standalone core identity without changing app metadata ([f8b6935](https://github.com/grafana/dataviz/commit/f8b6935343c134c4b4f35adf5764363f802f8382))
* **relations:** keep pending node positions and view across saves ([#839](https://github.com/grafana/dataviz/issues/839)) ([e03a622](https://github.com/grafana/dataviz/commit/e03a622a9a481bdbfc309dbf12c7af346e3145dc))
* **renderer:** address the review of the chart report ([180f5f3](https://github.com/grafana/dataviz/commit/180f5f3c0bc586cab54e570516d1504698ec46d2))
* **renderer:** pair the series and the items of the same name, and give mixed to a candlestick ([086641f](https://github.com/grafana/dataviz/commit/086641f28ce3820e0091f20c968bde46fddd54e2))
* **renderer:** parse script import scans from the syntax tree ([#852](https://github.com/grafana/dataviz/issues/852)) ([54ce73f](https://github.com/grafana/dataviz/commit/54ce73fd3f6b96a410b5877b8cdf1a8eee186dfc))
* **renderer:** replace lone surrogates before toImage encodes the SVG ([#824](https://github.com/grafana/dataviz/issues/824)) ([73c3ccc](https://github.com/grafana/dataviz/commit/73c3ccc6d953ba4da3398ad389b569d5c0ad7d5b))
* **tooltip:** resolve the pinned footer from rows when no item is pinned ([#843](https://github.com/grafana/dataviz/issues/843)) ([c7ea5e0](https://github.com/grafana/dataviz/commit/c7ea5e0d144a35b3a6819df5b8de2f927bf08cce))

## [0.25.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.24.1...grafana-echarts-renderer/v0.25.0) (2026-12-14)


### 🎉 Features

* **hierarchy:** Labels, Sort and Levels shown options ([#725](https://github.com/grafana/dataviz/issues/725)) ([#742](https://github.com/grafana/dataviz/issues/742)) ([9ecea4e](https://github.com/grafana/dataviz/commit/9ecea4e620497dfb334b4ed31f72dab625ffa3cb))
* **hierarchy:** levels from text fields and labels ([#712](https://github.com/grafana/dataviz/issues/712)) ([#729](https://github.com/grafana/dataviz/issues/729)) ([2f22b6f](https://github.com/grafana/dataviz/commit/2f22b6f0c328488830c8e3662093984d809ebb90))
* **multivariate:** use field Min and Max for the axis range ([#695](https://github.com/grafana/dataviz/issues/695)) ([de16f9f](https://github.com/grafana/dataviz/commit/de16f9f043ec3862e1066ea9fcd4d35ce49c56b1))
* **table:** add @grafana/table as a thin wrapper over the published TableNG ([#806](https://github.com/grafana/dataviz/issues/806)) ([140dc3d](https://github.com/grafana/dataviz/commit/140dc3d33884b73bfbde425c59ef1b492f05dbe7))


### 🐛 Bug Fixes

* **histogram:** draw zero and negative native histogram buckets on a symlog x axis ([#716](https://github.com/grafana/dataviz/issues/716)) ([be17199](https://github.com/grafana/dataviz/commit/be17199d436588473243732239121ffcaa091e12))
* **part-to-whole:** say what Hide in area hides on a pie ([#182](https://github.com/grafana/dataviz/issues/182)) ([#700](https://github.com/grafana/dataviz/issues/700)) ([ad023f3](https://github.com/grafana/dataviz/commit/ad023f3d90b57f7fd3d0f004a8be3f70e70dde00))
* **relations:** color derived nodes by name under the by-name palette ([#766](https://github.com/grafana/dataviz/issues/766)) ([e115cda](https://github.com/grafana/dataviz/commit/e115cda7c181e0d1f06ed394b9f7b1c40836d207))
* **relations:** keep the chord gradient on each ribbon after a resize ([#697](https://github.com/grafana/dataviz/issues/697)) ([999490e](https://github.com/grafana/dataviz/commit/999490e88c4fde8ab7a000bbdc0d0605709e6fc6))
* **relations:** offer filters on a derived node only from the edges that touch it ([#767](https://github.com/grafana/dataviz/issues/767)) ([d3af866](https://github.com/grafana/dataviz/commit/d3af866be4acfd2445d2926fc5a396d319e0cc70))

## [0.24.1](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.24.0...grafana-echarts-renderer/v0.24.1) (2026-12-11)


### 🐛 Bug Fixes

* **gauge:** fit the gauges to the new size after a panel resize ([#696](https://github.com/grafana/dataviz/issues/696)) ([fb9e402](https://github.com/grafana/dataviz/commit/fb9e4024cab86d7c73b60b4ba31b98f62dae11c6))
* **renderer:** add the info-circle and spinner icons to icons.json ([#672](https://github.com/grafana/dataviz/issues/672)) ([#686](https://github.com/grafana/dataviz/issues/686)) ([852c428](https://github.com/grafana/dataviz/commit/852c4283a58eddfc097f3a45f9bff1809bb1147f))

## [0.24.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.23.1...grafana-echarts-renderer/v0.24.0) (2026-12-10)


### 🎉 Features

* **boxplot:** draw several boxplot series side by side ([#495](https://github.com/grafana/dataviz/issues/495)) ([#507](https://github.com/grafana/dataviz/issues/507)) ([ec89906](https://github.com/grafana/dataviz/commit/ec89906ccb8e1774b28e45c673b042671804a8d3))
* **heatmap:** draw dashboard annotations and add them from the chart ([#602](https://github.com/grafana/dataviz/issues/602)) ([650e9b6](https://github.com/grafana/dataviz/commit/650e9b6c92b9ef7b339131dd05c23a343a8990df))


### 🐛 Bug Fixes

* **echarts:** let a touch swipe scroll past heatmap, timeline and parallel charts ([#577](https://github.com/grafana/dataviz/issues/577)) ([a6ffa09](https://github.com/grafana/dataviz/commit/a6ffa098fd9598a594d19fd6f5bba49ffd90d5e2))
* **histogram:** keep hidden axis overrides from splitting stacks ([#618](https://github.com/grafana/dataviz/issues/618)) ([19acf3d](https://github.com/grafana/dataviz/commit/19acf3d3c0055a9ca501a2f3adc4ad9210d7abc0))
* **stat:** sort the sparkline rows when two timestamps are swapped ([#701](https://github.com/grafana/dataviz/issues/701)) ([f78dfc0](https://github.com/grafana/dataviz/commit/f78dfc0c28b6a3c27093d800162a846b2459ef5e))

## [0.23.1](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.23.0...grafana-echarts-renderer/v0.23.1) (2026-12-09)


### 🐛 Bug Fixes

* **stat:** keep the stat options after a change to another panel type and back ([#680](https://github.com/grafana/dataviz/issues/680)) ([d80ae0b](https://github.com/grafana/dataviz/commit/d80ae0bebacdcf59074085c029d0053df3d3e47b))

## [0.23.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.22.2...grafana-echarts-renderer/v0.23.0) (2026-12-09)


### 🎉 Features

* **cartesian:** add the core Bar alignment option for bars on a time axis ([#122](https://github.com/grafana/dataviz/issues/122)) ([#515](https://github.com/grafana/dataviz/issues/515)) ([fb3a381](https://github.com/grafana/dataviz/commit/fb3a381075c9686470cbf63316e0dd173cea07e4))
* **ECharts:** gauge draws live data, opens data links, has an accessible name, and keeps options on a panel change ([#640](https://github.com/grafana/dataviz/issues/640)) ([fe04b02](https://github.com/grafana/dataviz/commit/fe04b02e1e7977ef1fe2cdbda6b3e83c4236d145))
* **echarts:** touch gestures for cartesian charts ([#556](https://github.com/grafana/dataviz/issues/556)) ([a123817](https://github.com/grafana/dataviz/commit/a1238175daca57f49e1640ecb150144e821a9ec7))
* **heatmap:** add value name, cell unit and decimals, and core tooltip rows ([#603](https://github.com/grafana/dataviz/issues/603)) ([8686642](https://github.com/grafana/dataviz/commit/86866424de336e3d34c94867177df108dac93d37))
* **heatmap:** core color schemes, steps and reverse ([#601](https://github.com/grafana/dataviz/issues/601)) ([6bf4be5](https://github.com/grafana/dataviz/commit/6bf4be59a44eb9afedd8b8476986f583f9ffe763))
* **stat:** sparkline gaps for a missing interval, and sort by time ([#641](https://github.com/grafana/dataviz/issues/641)) ([4c84eda](https://github.com/grafana/dataviz/commit/4c84eda1dac7ee7e3715cda33882efd4db1875ee))


### 🐛 Bug Fixes

* **cartesian:** hide line options and the duplicate Line width for a histogram ([#410](https://github.com/grafana/dataviz/issues/410)) ([#523](https://github.com/grafana/dataviz/issues/523)) ([3b1c5fc](https://github.com/grafana/dataviz/commit/3b1c5fcb3667a297b81e564179364b67f4d0c252))
* **cartesian:** keep axis label inside panel in bar mode ([#619](https://github.com/grafana/dataviz/issues/619)) ([9d0e854](https://github.com/grafana/dataviz/commit/9d0e854ed7b31b015e7bc695fb44e9fcca233c1b))
* **deps:** update dependency react-hook-form to v7.93.0 ([#681](https://github.com/grafana/dataviz/issues/681)) ([f29563b](https://github.com/grafana/dataviz/commit/f29563b5637e6537247974695f5c8e1e1aae206e))
* **deps:** update grafana to v13.3.2 ([#657](https://github.com/grafana/dataviz/issues/657)) ([08c8843](https://github.com/grafana/dataviz/commit/08c88433e3fbf5f8ddeec21e4ea826cb311cf64a))
* **echarts:** keep charts sharp after a browser zoom ([#645](https://github.com/grafana/dataviz/issues/645)) ([86ae67a](https://github.com/grafana/dataviz/commit/86ae67ae3ba6a60837d7a4e98b7760d5a8e5c047))
* **security/medium/plugins:** update dependency @plugins/grafana-clock-panel&gt;moment to v2.31.0 [security] ([#655](https://github.com/grafana/dataviz/issues/655)) ([2f37d75](https://github.com/grafana/dataviz/commit/2f37d7518ef89f1ce04e9a323e9cef281d06220d))
* **stat:** move the percent change arrow on resize, keep modifier keys on a data link click ([#642](https://github.com/grafana/dataviz/issues/642)) ([dcc942d](https://github.com/grafana/dataviz/commit/dcc942d3bb8c47f2447ff2f71ae231daf4916df3))

## [0.22.2](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.22.1...grafana-echarts-renderer/v0.22.2) (2026-12-07)


### 🐛 Bug Fixes

* **deps:** update dependency @emotion/css to v11.13.5 ([#484](https://github.com/grafana/dataviz/issues/484)) ([952dff4](https://github.com/grafana/dataviz/commit/952dff4a77b2642d1d410c20a0acdae6675ea4f5))
* **echarts:** reuse percent field reductions across redraws ([#623](https://github.com/grafana/dataviz/issues/623)) ([aa6eec9](https://github.com/grafana/dataviz/commit/aa6eec9260a6c3b701aac49ae5632b04cf26f730))
* **echarts:** settle a GeoJSON file whose ok response is not JSON ([#548](https://github.com/grafana/dataviz/issues/548)) ([0346f32](https://github.com/grafana/dataviz/commit/0346f32dd8c9738617391b4048f366707bd35616))
* **echarts:** use theme colors for the sunburst labels and arc borders ([#599](https://github.com/grafana/dataviz/issues/599)) ([76e924e](https://github.com/grafana/dataviz/commit/76e924e6a4466825cfc11249ebdd457d487cf60d))

## [0.22.1](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.22.0...grafana-echarts-renderer/v0.22.1) (2026-12-04)


### 🐛 Bug Fixes

* **renderer:** keep the time picker in place when its tab changes ([191207b](https://github.com/grafana/dataviz/commit/191207b949049a5945e56e260bad1434f4152305))
* **renderer:** open the time picker above its button when the space below is too small ([ce724ca](https://github.com/grafana/dataviz/commit/ce724ca4c6c31c718530d622e6ce1a2f7cf63a88))

## [0.22.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.21.1...grafana-echarts-renderer/v0.22.0) (2026-12-04)


### 🎉 Features

* **cartesian:** support X tick rotation in Histogram mode ([#413](https://github.com/grafana/dataviz/issues/413)) ([#454](https://github.com/grafana/dataviz/issues/454)) ([f9f5846](https://github.com/grafana/dataviz/commit/f9f5846f1db3aee422efb853c46c132a53a6e743))
* **echarts:** multivariate panel reads one-frame-per-series responses ([#500](https://github.com/grafana/dataviz/issues/500)) ([1afb744](https://github.com/grafana/dataviz/commit/1afb74412d1333de7c47eda1027c02c88a324504))

## [0.21.1](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.21.0...grafana-echarts-renderer/v0.21.1) (2026-12-04)


### 🐛 Bug Fixes

* **cartesian:** make the Axis options work in Histogram mode ([#411](https://github.com/grafana/dataviz/issues/411)) ([#453](https://github.com/grafana/dataviz/issues/453)) ([c7c9d28](https://github.com/grafana/dataviz/commit/c7c9d2848870b3997c1458535cb842a365068849))

## [0.21.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.20.0...grafana-echarts-renderer/v0.21.0) (2026-12-03)


### 🎉 Features

* **pie:** add standalone build, packaging, and release configuration ([5ddfba1](https://github.com/grafana/dataviz/commit/5ddfba11782138fa614688918bc2f42840b17d6a))


### 🐛 Bug Fixes

* **cartesian:** draw the buckets of a native histogram with a bucket below 0 ([#391](https://github.com/grafana/dataviz/issues/391)) ([#469](https://github.com/grafana/dataviz/issues/469)) ([395a9a5](https://github.com/grafana/dataviz/commit/395a9a52be078d9a22db8603f96a3cce42cd907d))
* **deps:** update dependency @react-aria/focus to v3.22.1 ([#498](https://github.com/grafana/dataviz/issues/498)) ([4f0f966](https://github.com/grafana/dataviz/commit/4f0f9662e7d03bbe0a67af23b7712b634a1e58f0))
* **echarts:** fetch a GeoJSON file again after a failed fetch ([#355](https://github.com/grafana/dataviz/issues/355)) ([d6485c3](https://github.com/grafana/dataviz/commit/d6485c3f400c64418348132843d165b9ae277ebd))
* **pie:** allow release version bumps in webpack config test ([9c928e8](https://github.com/grafana/dataviz/commit/9c928e801858917071d0c989ef233838ee51288b))
* **relations:** do not show the layout weight 1 for a null edge value ([#479](https://github.com/grafana/dataviz/issues/479)) ([32102e5](https://github.com/grafana/dataviz/commit/32102e5da2e28da8451b55d85863d57024d49323))
* **renderer:** accept an installed peer version inside the peer range ([#504](https://github.com/grafana/dataviz/issues/504)) ([5d6a275](https://github.com/grafana/dataviz/commit/5d6a27550f0d879471a0f48c193df5566c1b3ae3))

## [0.20.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.19.1...grafana-echarts-renderer/v0.20.0) (2026-12-03)


### 🎉 Features

* **cartesian:** make Histogram a Series type ([#407](https://github.com/grafana/dataviz/issues/407)) ([5dc9311](https://github.com/grafana/dataviz/commit/5dc9311dde80e63949c6ceee853b32382ef2850d))

## [0.19.1](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.19.0...grafana-echarts-renderer/v0.19.1) (2026-12-03)


### 🐛 Bug Fixes

* **cartesian:** show the core icon and tooltip on the Line interpolation button ([#455](https://github.com/grafana/dataviz/issues/455)) ([8bf8ff5](https://github.com/grafana/dataviz/commit/8bf8ff576dd90b0a0d91acf7b0d677f239436e02))
* **renderer:** add the calendar icons of the time picker ([#425](https://github.com/grafana/dataviz/issues/425)) ([5280d6c](https://github.com/grafana/dataviz/commit/5280d6c54f5b8510d404d0e29f4879a97c520a75))

## [0.19.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.18.0...grafana-echarts-renderer/v0.19.0) (2026-12-03)


### 🎉 Features

* **echarts:** read every frame in the matrix heatmap and the hierarchy flat path ([#422](https://github.com/grafana/dataviz/issues/422)) ([104bf50](https://github.com/grafana/dataviz/commit/104bf506d444aa07bf16847283c39cf8e52eb907))
* **stat:** presets supplier ([#283](https://github.com/grafana/dataviz/issues/283)) ([#431](https://github.com/grafana/dataviz/issues/431)) ([a8df15d](https://github.com/grafana/dataviz/commit/a8df15d2f3e3fd167b226cf712010854403869fe))


### 🐛 Bug Fixes

* **heatmap:** use the default color scheme ([#409](https://github.com/grafana/dataviz/issues/409)) ([538f24e](https://github.com/grafana/dataviz/commit/538f24eef5c869c56fb2b96d7a81d93f7a99b6e6))

## [0.18.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.17.0...grafana-echarts-renderer/v0.18.0) (2026-12-03)


### 🎉 Features

* **multivariate:** add a use-case dashboard with real datasource queries ([#424](https://github.com/grafana/dataviz/issues/424)) ([ea5e93a](https://github.com/grafana/dataviz/commit/ea5e93a8f71fac9725b1620e6ad2b823a43c4f72))
* **renderer:** show the moved time range during a pan ([#403](https://github.com/grafana/dataviz/issues/403)) ([d64d6db](https://github.com/grafana/dataviz/commit/d64d6db0951ead5e412e1e631d0f9afac4048d92))


### 🐛 Bug Fixes

* **deps:** patch cross-spawn and websocket-driver, update react and pin test deps ([#421](https://github.com/grafana/dataviz/issues/421)) ([99abd4d](https://github.com/grafana/dataviz/commit/99abd4d2534d858d68cab30f6573c539209f81a4))
* **renderer:** show the panel message in the data issue view ([#252](https://github.com/grafana/dataviz/issues/252)) ([#408](https://github.com/grafana/dataviz/issues/408)) ([e6ce274](https://github.com/grafana/dataviz/commit/e6ce27484b5b8024f90a91f15a23af39b84c263a))

## [0.17.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.16.0...grafana-echarts-renderer/v0.17.0) (2026-12-02)


### 🎉 Features

* **renderer:** toImage support (contract 1.23.0) ([#399](https://github.com/grafana/dataviz/issues/399)) ([8437b93](https://github.com/grafana/dataviz/commit/8437b930d7b158b2b965681680e7797fd11bb5ef))


### 🐛 Bug Fixes

* **cartesian:** clip the Fill below to band ([#402](https://github.com/grafana/dataviz/issues/402)) ([4a11a73](https://github.com/grafana/dataviz/commit/4a11a735dc21623dc7be231bb2bd6e9b693a7b5b))
* **cartesian:** keep core Histogram options on a panel type change ([#309](https://github.com/grafana/dataviz/issues/309)) ([#386](https://github.com/grafana/dataviz/issues/386)) ([2ee2333](https://github.com/grafana/dataviz/commit/2ee2333ef23fcc146b144292824e125383b20d77))
* **heatmap:** apply rowsFrame.yBucketScale to dense heatmap-cells frame ([#401](https://github.com/grafana/dataviz/issues/401)) ([71757c9](https://github.com/grafana/dataviz/commit/71757c9954fc59607cbc1e8f0893e64c83752541))

## [0.16.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.15.0...grafana-echarts-renderer/v0.16.0) (2026-12-02)


### 🎉 Features

* **renderer:** add the Add annotation UI ([#251](https://github.com/grafana/dataviz/issues/251)) ([#382](https://github.com/grafana/dataviz/issues/382)) ([9e2b3d3](https://github.com/grafana/dataviz/commit/9e2b3d38d0682866c8f1ac63661550f6d82b6e6d))


### 🐛 Bug Fixes

* **cartesian:** draw histogram buckets of different sizes on log2 axis ([#384](https://github.com/grafana/dataviz/issues/384)) ([f9b2bb6](https://github.com/grafana/dataviz/commit/f9b2bb64bc60f4014e419e88e450463fd4f88ebd))
* **echarts:** apply the field config of a panel change handler on the first render ([#389](https://github.com/grafana/dataviz/issues/389)) ([d4d0c16](https://github.com/grafana/dataviz/commit/d4d0c1696d102c4d785416b4477ca5d955ee4bc7))
* **relations:** remove Wrap from Label overflow until it wraps ([#183](https://github.com/grafana/dataviz/issues/183)) ([#383](https://github.com/grafana/dataviz/issues/383)) ([2132970](https://github.com/grafana/dataviz/commit/21329702b2829e70bedfe68557567ae867648852))

## [0.15.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.14.0...grafana-echarts-renderer/v0.15.0) (2026-12-02)


### 🎉 Features

* **cartesian:** add the Time zone option of core Time series ([#131](https://github.com/grafana/dataviz/issues/131)) ([#377](https://github.com/grafana/dataviz/issues/377)) ([f408144](https://github.com/grafana/dataviz/commit/f40814499e39ec5ce04a5387800edef264410d26))


### 🐛 Bug Fixes

* **deps:** update dependency semver to v7.8.6 ([#378](https://github.com/grafana/dataviz/issues/378)) ([efa0e55](https://github.com/grafana/dataviz/commit/efa0e5583fbde3daa5f670de851017744185eb31))

## [0.14.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.13.0...grafana-echarts-renderer/v0.14.0) (2026-12-01)


### 🎉 Features

* **renderer:** refresh themes and style the chat action ([#299](https://github.com/grafana/dataviz/issues/299)) ([e318625](https://github.com/grafana/dataviz/commit/e3186259475affe98ad0b4a0a87b58339bf11456))
* **renderer:** apply advanced chart options ([#374](https://github.com/grafana/dataviz/issues/374)) ([c1134e6](https://github.com/grafana/dataviz/commit/c1134e6ae34838224ad96f1cb8c382af609a8dca))


### 🐛 Bug Fixes

* **deps:** update dependency @floating-ui/react to v0.27.20 ([#376](https://github.com/grafana/dataviz/issues/376)) ([6ff021b](https://github.com/grafana/dataviz/commit/6ff021b246dfe024017c1894f770bc596af3bf92))

## [0.13.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.12.0...grafana-echarts-renderer/v0.13.0) (2026-12-01)


### 🎉 Features

* **renderer:** give the core panel place of each chart option and check it ([#369](https://github.com/grafana/dataviz/issues/369)) ([1d91f2c](https://github.com/grafana/dataviz/commit/1d91f2ca304235ce797be0a7eda58f52dfc3ea39))

## [0.12.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.11.2...grafana-echarts-renderer/v0.12.0) (2026-12-01)


### 🎉 Features

* **renderer:** write chart-options.json with its hash and panel versions ([#368](https://github.com/grafana/dataviz/issues/368)) ([2175127](https://github.com/grafana/dataviz/commit/2175127f065b43bc99c4f9a1856aa281e7f3daef))

## [0.11.2](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.11.1...grafana-echarts-renderer/v0.11.2) (2026-12-01)


### 🐛 Bug Fixes

* **dev-stack:** bind published ports to loopback ([#366](https://github.com/grafana/dataviz/issues/366)) ([129fa82](https://github.com/grafana/dataviz/commit/129fa82433379a14a07a7ed663b491efbd1beb3d))
* **echarts:** avoid spreading large arrays into call arguments ([#365](https://github.com/grafana/dataviz/issues/365)) ([6788855](https://github.com/grafana/dataviz/commit/67888551a7131e9dac886fed4ce68ee9666d4321))

## [0.11.1](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.11.0...grafana-echarts-renderer/v0.11.1) (2026-11-30)


### 🐛 Bug Fixes

* **echarts:** build the proximity hover points from the drawn data ([#349](https://github.com/grafana/dataviz/issues/349)) ([9bf305b](https://github.com/grafana/dataviz/commit/9bf305b38d0b394ac9a59e84570e3dc633ea57cd))

## [0.11.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.10.0...grafana-echarts-renderer/v0.11.0) (2026-11-30)


### 🎉 Features

* **renderer:** show the toolbarStart element of the App in the toolbar ([90b903d](https://github.com/grafana/dataviz/commit/90b903d20f55bb1e66534990e0c6eb8055ae8af4))


### 🐛 Bug Fixes

* **renderer:** a wide App element does not hide the refresh message, and the sandbox checks the toolbar layout ([60cd3bd](https://github.com/grafana/dataviz/commit/60cd3bd2a7971f9c8f2480faff97fd09cb06018d))
* **renderer:** show the time picker with each error that has a readable time range (renderer.80, delivery.31) ([32e992a](https://github.com/grafana/dataviz/commit/32e992a11089c72b1af98059507195f3b44a47e3))
* **renderer:** type the failed parse that keeps the time range ([463340c](https://github.com/grafana/dataviz/commit/463340c97d2cfa30a747f3f49872ffec5a0ea9e4))

## [0.10.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.9.0...grafana-echarts-renderer/v0.10.0) (2026-11-30)


### 🎉 Features

* **echarts:** Renderer draws the stat panel ([#257](https://github.com/grafana/dataviz/issues/257)) ([#324](https://github.com/grafana/dataviz/issues/324)) ([14011d8](https://github.com/grafana/dataviz/commit/14011d8f50909d54c3cb0b92cedc804e2e764f95))

## [0.9.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.8.0...grafana-echarts-renderer/v0.9.0) (2026-11-30)


### 🎉 Features

* **ECharts:** Cartesian gradient modes ([#318](https://github.com/grafana/dataviz/issues/318)) ([c4f068d](https://github.com/grafana/dataviz/commit/c4f068d124c2b179f623d3823a5993e0b10991d5))


### 🐛 Bug Fixes

* **echarts:** remove axis breaks from the binned heatmap bucket axis ([#180](https://github.com/grafana/dataviz/issues/180)) ([#312](https://github.com/grafana/dataviz/issues/312)) ([21cf47b](https://github.com/grafana/dataviz/commit/21cf47bba4527517f5345cadc0f0f6fd218a3799))
* **geo:** guard non-string config.src in getLayerSrc ([#334](https://github.com/grafana/dataviz/issues/334)) ([987dc0c](https://github.com/grafana/dataviz/commit/987dc0c4a07ef68206d5a7ccefb7396715bbd3fb))
* **relation:** graph moving when layout not changing, missing force layout tests ([3208b53](https://github.com/grafana/dataviz/commit/3208b53193a8b31f5344d34cb7215d8b074a9378))

## [0.8.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.7.1...grafana-echarts-renderer/v0.8.0) (2026-11-24)


### 🎉 Features

* **echarts:** add Fill below to for cartesian line series ([#121](https://github.com/grafana/dataviz/issues/121)) ([#317](https://github.com/grafana/dataviz/issues/317)) ([f628dee](https://github.com/grafana/dataviz/commit/f628deeb80667f48163033255578b7406bd224d3))


### 🐛 Bug Fixes

* **echarts:** draw sparse heatmap-cells frames on a log 2 Y axis ([#304](https://github.com/grafana/dataviz/issues/304)) ([#315](https://github.com/grafana/dataviz/issues/315)) ([d27a636](https://github.com/grafana/dataviz/commit/d27a6364cd323973154baf232152e4c2678af157))

## [0.7.1](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.7.0...grafana-echarts-renderer/v0.7.1) (2026-11-24)


### 🐛 Bug Fixes

* **echarts:** hide heatmap bucket axis labels that overlap ([#305](https://github.com/grafana/dataviz/issues/305)) ([#313](https://github.com/grafana/dataviz/issues/313)) ([865ccbf](https://github.com/grafana/dataviz/commit/865ccbf410c07372dfd0b62178c09cd68be6aefb))
* **echarts:** keep core Heatmap options on a change ([#314](https://github.com/grafana/dataviz/issues/314)) ([1af7515](https://github.com/grafana/dataviz/commit/1af7515bab375bf6056b1e1f548fbe47bdc28531))

## [0.7.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.6.0...grafana-echarts-renderer/v0.7.0) (2026-11-19)


### 🎉 Features

* **echarts:** send a chart point to chat from the tooltip ([139d864](https://github.com/grafana/dataviz/commit/139d864b435eeb565506a7737f122ac5fb9a0809))
* **echarts:** stat panel init ([410b7f1](https://github.com/grafana/dataviz/commit/410b7f19e8649067a6c69139c59a83c165dd7ff8))

## [0.6.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.5.0...grafana-echarts-renderer/v0.6.0) (2026-11-19)


### 🎉 Features

* **ECharts:** Renderer draws the gauge panel, on viz contract 1.10.0 ([#242](https://github.com/grafana/dataviz/issues/242)) ([301ccdc](https://github.com/grafana/dataviz/commit/301ccdcb9a7505091c1ccaf5896ad3e387988b0e))

## [0.5.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.4.0...grafana-echarts-renderer/v0.5.0) (2026-11-19)


### 🎉 Features

* **ECharts:** Gauge panel (beta) ([#240](https://github.com/grafana/dataviz/issues/240)) ([8e86401](https://github.com/grafana/dataviz/commit/8e86401293cfab7148d88326d11da4bf56d8c884))
* **echarts:** request new data when the Renderer time range changes ([5112921](https://github.com/grafana/dataviz/commit/51129212d476c9d06935df5c8de97fb7f7c5f6b5))

## [0.4.0](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.3.1...grafana-echarts-renderer/v0.4.0) (2026-11-17)


### 🎉 Features

* **echarts:** keep the legend changes of the user after update ([#209](https://github.com/grafana/dataViz/issues/209)) ([#227](https://github.com/grafana/dataViz/issues/227)) ([ed28227](https://github.com/grafana/dataViz/commit/ed28227f9807e482d9b4a697cd029cbbddf5013b))

## [0.3.1](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.3.0...grafana-echarts-renderer/v0.3.1) (2026-11-17)


### 🐛 Bug Fixes

* **ci:** check only the plugins a PR changes, and update clock-panel to @grafana/* 13.3.0 ([#228](https://github.com/grafana/dataViz/issues/228)) ([641ee4b](https://github.com/grafana/dataViz/commit/641ee4ba7c67f02710639e3286b11286a271f287))

## [0.3.0](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.2.1...grafana-echarts-renderer/v0.3.0) (2026-11-17)


### 🎉 Features

* **echarts:** remove @grafana/runtime from the Renderer bundle ([#140](https://github.com/grafana/dataViz/issues/140)) ([#211](https://github.com/grafana/dataViz/issues/211)) ([73d4df0](https://github.com/grafana/dataViz/commit/73d4df0f215c560d18737a60573a3a9cc0fc0959))

## [0.2.1](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.2.0...grafana-echarts-renderer/v0.2.1) (2026-11-16)


### 🐛 Bug Fixes

* **ECharts:** Renderer ignores a late finished event from an earlier … ([#195](https://github.com/grafana/dataViz/issues/195)) ([47af7e4](https://github.com/grafana/dataViz/commit/47af7e4a492b656eece8a9248a6ad34dda654e03))

## [0.2.0](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.1.0...grafana-echarts-renderer/v0.2.0) (2026-11-16)


### ⚠ BREAKING CHANGES

* **echarts:** read viz contract 1.7.0 and give each refresh an id ([#210](https://github.com/grafana/dataViz/issues/210))

### 🎉 Features

* **echarts:** read viz contract 1.7.0 and give each refresh an id ([#210](https://github.com/grafana/dataViz/issues/210)) ([5404df7](https://github.com/grafana/dataViz/commit/5404df78a184ca75527e4b40ba8914f6f735e58c))

## [0.1.0](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.0.1...grafana-echarts-renderer/v0.1.0) (2026-11-13)


### 🎉 Features

* **CI:** release tagged versions of the Renderer ([#196](https://github.com/grafana/dataViz/issues/196)) ([#197](https://github.com/grafana/dataViz/issues/197)) ([f124035](https://github.com/grafana/dataViz/commit/f124035147b76572eb3120304168fe4eba87fa20))

## Changelog
