# 仕様値が空欄になる場合の切り分け

親カテゴリに表示列があり、子カテゴリの一部だけ値が空欄の場合は、仕様値そのものの欠損と参照不一致を区別する。本変更は既存データの読み取り互換性だけを拡張する。値の生成・データ修復・DB更新は行わない。

本番ではまずバックアップを取得し、コピー上で以下を確認する。管理者が確認するための読み取り専用 SQL の例（カテゴリ名は対象に置換）。

```sql
SELECT p.id, p.model_number, c.name AS category, pa.key, pa.label, pa.value, pa.unit
FROM parts p JOIN categories c ON c.id=p.category_id
JOIN part_attributes pa ON pa.part_id=p.id
WHERE c.name='コンデンサ' OR c.parent_id IN (SELECT id FROM categories WHERE name='コンデンサ')
ORDER BY p.id, pa.id;
SELECT c.name, ad.id, ad.key, ad.label, ad.data_type, ad.unit
FROM attribute_definitions ad JOIN categories c ON c.id=ad.category_id
WHERE c.name='コンデンサ' OR c.parent_id IN (SELECT id FROM categories WHERE name='コンデンサ')
ORDER BY c.id, ad.id;
SELECT p.id, p.model_number, ad.key, ad.label, v.value_text, v.value_number, v.display_value, v.unit
FROM part_attribute_values v JOIN parts p ON p.id=v.part_id
JOIN attribute_definitions ad ON ad.id=v.attribute_definition_id
JOIN categories c ON c.id=p.category_id
WHERE c.name='コンデンサ' OR c.parent_id IN (SELECT id FROM categories WHERE name='コンデンサ')
ORDER BY p.id, ad.id;
```

値が両形式に存在しない場合、表示処理では復旧できない。データの入ったバックアップと比較し、必要な行だけを別途復旧する。値を型番から推測しない。曖昧な仕様候補は自動で統合しない。
