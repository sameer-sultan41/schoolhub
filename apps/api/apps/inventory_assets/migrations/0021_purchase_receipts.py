import django.db.models.deletion
import uuid
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('inventory_assets', '0020_purchase_order_status_fields'),
        ('tenancy', '0012_tenantsettings_inventory'),
    ]

    operations = [
        migrations.CreateModel(
            name='PurchaseReceipt',
            fields=[
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('created_at', models.DateTimeField(auto_now_add=True, db_index=True)),
                ('created_by', models.UUIDField(blank=True, editable=False, null=True)),
                ('received_on', models.DateField()),
                ('delivery_note_no', models.CharField(blank=True, default='', help_text="The supplier's delivery note.", max_length=50)),
                ('idempotency_key', models.CharField(max_length=64)),
                ('received_by', models.UUIDField(help_text='users(id).')),
                ('purchase_order', models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name='receipts', to='inventory_assets.purchaseorder')),
                ('tenant', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='+', to='tenancy.tenant')),
            ],
            options={
                'db_table': 'purchase_receipts',
                'ordering': ['-received_on', '-created_at', 'id'],
            },
        ),
        migrations.CreateModel(
            name='PurchaseReceiptItem',
            fields=[
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('created_at', models.DateTimeField(auto_now_add=True, db_index=True)),
                ('created_by', models.UUIDField(blank=True, editable=False, null=True)),
                ('quantity', models.DecimalField(decimal_places=2, max_digits=12)),
                ('purchase_order_item', models.ForeignKey(db_constraint=False, on_delete=django.db.models.deletion.PROTECT, related_name='receipt_lines', to='inventory_assets.purchaseorderitem')),
                ('purchase_receipt', models.ForeignKey(db_constraint=False, on_delete=django.db.models.deletion.PROTECT, related_name='lines', to='inventory_assets.purchasereceipt')),
                ('tenant', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='+', to='tenancy.tenant')),
            ],
            options={
                'db_table': 'purchase_receipt_items',
                'ordering': ['purchase_order_item__line_no', 'id'],
            },
        ),
        migrations.AddIndex(
            model_name='purchasereceipt',
            index=models.Index(fields=['tenant', 'purchase_order'], name='purchase_receipts_order_idx'),
        ),
        migrations.AddConstraint(
            model_name='purchasereceipt',
            constraint=models.UniqueConstraint(fields=('tenant', 'idempotency_key'), name='purchase_receipts_key_unique'),
        ),
        migrations.AddConstraint(
            model_name='purchasereceiptitem',
            constraint=models.UniqueConstraint(fields=('tenant', 'purchase_receipt', 'purchase_order_item'), name='purchase_receipt_items_line_once'),
        ),
        migrations.AddConstraint(
            model_name='purchasereceiptitem',
            constraint=models.CheckConstraint(condition=models.Q(('quantity__gt', 0)), name='purchase_receipt_items_quantity'),
        ),
    ]
