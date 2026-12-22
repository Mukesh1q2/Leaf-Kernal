export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      abandoned_carts: {
        Row: {
          cart_snapshot: Json
          cart_total: number | null
          created_at: string | null
          id: string
          recovered: boolean | null
          recovery_email_sent: boolean | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          cart_snapshot?: Json
          cart_total?: number | null
          created_at?: string | null
          id?: string
          recovered?: boolean | null
          recovery_email_sent?: boolean | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          cart_snapshot?: Json
          cart_total?: number | null
          created_at?: string | null
          id?: string
          recovered?: boolean | null
          recovery_email_sent?: boolean | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      addresses: {
        Row: {
          address_line1: string
          address_line2: string | null
          city: string
          created_at: string
          full_name: string
          id: string
          is_default: boolean | null
          label: string | null
          phone: string | null
          pincode: string
          state: string
          user_id: string
        }
        Insert: {
          address_line1: string
          address_line2?: string | null
          city: string
          created_at?: string
          full_name: string
          id?: string
          is_default?: boolean | null
          label?: string | null
          phone?: string | null
          pincode: string
          state: string
          user_id: string
        }
        Update: {
          address_line1?: string
          address_line2?: string | null
          city?: string
          created_at?: string
          full_name?: string
          id?: string
          is_default?: boolean | null
          label?: string | null
          phone?: string | null
          pincode?: string
          state?: string
          user_id?: string
        }
        Relationships: []
      }
      admin_activity_log: {
        Row: {
          action: string
          admin_id: string
          created_at: string
          details: Json | null
          entity_id: string | null
          entity_type: string | null
          id: string
        }
        Insert: {
          action: string
          admin_id: string
          created_at?: string
          details?: Json | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
        }
        Update: {
          action?: string
          admin_id?: string
          created_at?: string
          details?: Json | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
        }
        Relationships: []
      }
      announcements: {
        Row: {
          announcement_copy: string
          coupon_link_mode: string
          coupon_template: string
          created_at: string
          ends_at: string | null
          free_shipping_threshold: number
          id: string
          is_enabled: boolean
          name: string
          priority: number
          selected_coupon_id: string | null
          starts_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          announcement_copy?: string
          coupon_link_mode?: string
          coupon_template?: string
          created_at?: string
          ends_at?: string | null
          free_shipping_threshold?: number
          id?: string
          is_enabled?: boolean
          name: string
          priority?: number
          selected_coupon_id?: string | null
          starts_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          announcement_copy?: string
          coupon_link_mode?: string
          coupon_template?: string
          created_at?: string
          ends_at?: string | null
          free_shipping_threshold?: number
          id?: string
          is_enabled?: boolean
          name?: string
          priority?: number
          selected_coupon_id?: string | null
          starts_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "announcements_selected_coupon_id_fkey"
            columns: ["selected_coupon_id"]
            isOneToOne: false
            referencedRelation: "coupons"
            referencedColumns: ["id"]
          }
        ]
      }
      banners: {
        Row: {
          bg_color: string | null
          created_at: string
          cta_link: string | null
          cta_text: string | null
          desktop_focal_x: number
          desktop_focal_y: number
          display_mode: string
          ends_at: string | null
          id: string
          image_fit: string
          image_url: string | null
          is_active: boolean | null
          mobile_focal_x: number
          mobile_focal_y: number
          mobile_image_url: string | null
          overlay_strength: string
          position: string | null
          show_overlay_text: boolean
          sort_order: number | null
          starts_at: string | null
          subtitle: string | null
          tablet_focal_x: number
          tablet_focal_y: number
          tablet_image_url: string | null
          title: string
          updated_at: string
        }
        Insert: {
          bg_color?: string | null
          created_at?: string
          cta_link?: string | null
          cta_text?: string | null
          desktop_focal_x?: number
          desktop_focal_y?: number
          display_mode?: string
          ends_at?: string | null
          id?: string
          image_fit?: string
          image_url?: string | null
          is_active?: boolean | null
          mobile_focal_x?: number
          mobile_focal_y?: number
          mobile_image_url?: string | null
          overlay_strength?: string
          position?: string | null
          show_overlay_text?: boolean
          sort_order?: number | null
          starts_at?: string | null
          subtitle?: string | null
          tablet_focal_x?: number
          tablet_focal_y?: number
          tablet_image_url?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          bg_color?: string | null
          created_at?: string
          cta_link?: string | null
          cta_text?: string | null
          desktop_focal_x?: number
          desktop_focal_y?: number
          display_mode?: string
          ends_at?: string | null
          id?: string
          image_fit?: string
          image_url?: string | null
          is_active?: boolean | null
          mobile_focal_x?: number
          mobile_focal_y?: number
          mobile_image_url?: string | null
          overlay_strength?: string
          position?: string | null
          show_overlay_text?: boolean
          sort_order?: number | null
          starts_at?: string | null
          subtitle?: string | null
          tablet_focal_x?: number
          tablet_focal_y?: number
          tablet_image_url?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      blog_posts: {
        Row: {
          category: string | null
          content: string | null
          created_at: string
          excerpt: string | null
          featured_image_alt: string | null
          id: string
          image_url: string | null
          is_published: boolean | null
          published_at: string | null
          scheduled_at: string | null
          slug: string
          tags: string[] | null
          title: string
          updated_at: string
        }
        Insert: {
          category?: string | null
          content?: string | null
          created_at?: string
          excerpt?: string | null
          featured_image_alt?: string | null
          id?: string
          image_url?: string | null
          is_published?: boolean | null
          published_at?: string | null
          scheduled_at?: string | null
          slug: string
          tags?: string[] | null
          title: string
          updated_at?: string
        }
        Update: {
          category?: string | null
          content?: string | null
          created_at?: string
          excerpt?: string | null
          featured_image_alt?: string | null
          id?: string
          image_url?: string | null
          is_published?: boolean | null
          published_at?: string | null
          scheduled_at?: string | null
          slug?: string
          tags?: string[] | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      bundle_items: {
        Row: {
          bundle_id: string
          id: string
          product_id: string
          quantity: number | null
        }
        Insert: {
          bundle_id: string
          id?: string
          product_id: string
          quantity?: number | null
        }
        Update: {
          bundle_id?: string
          id?: string
          product_id?: string
          quantity?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "bundle_items_bundle_id_fkey"
            columns: ["bundle_id"]
            isOneToOne: false
            referencedRelation: "product_bundles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bundle_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      cart_items: {
        Row: {
          created_at: string
          id: string
          product_id: string
          quantity: number
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          product_id: string
          quantity?: number
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          product_id?: string
          quantity?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cart_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          created_at: string
          description: string | null
          id: string
          image_url: string | null
          is_active: boolean
          name: string
          parent_id: string | null
          slug: string
          sort_order: number | null
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          name: string
          parent_id?: string | null
          slug: string
          sort_order?: number | null
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          name?: string
          parent_id?: string | null
          slug?: string
          sort_order?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_conversations: {
        Row: {
          created_at: string
          id: string
          session_id: string | null
          title: string | null
          updated_at: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          session_id?: string | null
          title?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          session_id?: string | null
          title?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      chat_messages: {
        Row: {
          content: string
          conversation_id: string
          created_at: string
          id: string
          metadata: Json | null
          role: string
        }
        Insert: {
          content: string
          conversation_id: string
          created_at?: string
          id?: string
          metadata?: Json | null
          role: string
        }
        Update: {
          content?: string
          conversation_id?: string
          created_at?: string
          id?: string
          metadata?: Json | null
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "chat_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_inquiries: {
        Row: {
          created_at: string
          email: string
          id: string
          message: string
          name: string
          status: string
          subject: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          message: string
          name: string
          status?: string
          subject: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          message?: string
          name?: string
          status?: string
          subject?: string
        }
        Relationships: []
      }
      coupons: {
        Row: {
          applicable_ids: string[] | null
          applicable_to: string | null
          code: string
          created_at: string
          discount_type: string
          discount_value: number
          display_from: string | null
          display_message: string | null
          display_title: string | null
          display_to: string | null
          first_order_only: boolean | null
          id: string
          is_active: boolean | null
          is_referral_reward: boolean
          issued_for_user_id: string | null
          max_discount: number | null
          max_uses: number | null
          min_order_value: number | null
          per_customer_limit: number | null
          show_on_storefront: boolean
          updated_at: string
          used_count: number | null
          valid_from: string | null
          valid_to: string | null
        }
        Insert: {
          applicable_ids?: string[] | null
          applicable_to?: string | null
          code: string
          created_at?: string
          discount_type?: string
          discount_value?: number
          display_from?: string | null
          display_message?: string | null
          display_title?: string | null
          display_to?: string | null
          first_order_only?: boolean | null
          id?: string
          is_active?: boolean | null
          is_referral_reward?: boolean
          issued_for_user_id?: string | null
          max_discount?: number | null
          max_uses?: number | null
          min_order_value?: number | null
          per_customer_limit?: number | null
          show_on_storefront?: boolean
          updated_at?: string
          used_count?: number | null
          valid_from?: string | null
          valid_to?: string | null
        }
        Update: {
          applicable_ids?: string[] | null
          applicable_to?: string | null
          code?: string
          created_at?: string
          discount_type?: string
          discount_value?: number
          display_from?: string | null
          display_message?: string | null
          display_title?: string | null
          display_to?: string | null
          first_order_only?: boolean | null
          id?: string
          is_active?: boolean | null
          is_referral_reward?: boolean
          issued_for_user_id?: string | null
          max_discount?: number | null
          max_uses?: number | null
          min_order_value?: number | null
          per_customer_limit?: number | null
          show_on_storefront?: boolean
          updated_at?: string
          used_count?: number | null
          valid_from?: string | null
          valid_to?: string | null
        }
        Relationships: []
      }
      deliveries: {
        Row: {
          carrier: string | null
          created_at: string
          estimated_delivery: string | null
          id: string
          notes: string | null
          order_id: string
          status: string
          timeline: Json
          tracking_id: string | null
          updated_at: string
        }
        Insert: {
          carrier?: string | null
          created_at?: string
          estimated_delivery?: string | null
          id?: string
          notes?: string | null
          order_id: string
          status?: string
          timeline?: Json
          tracking_id?: string | null
          updated_at?: string
        }
        Update: {
          carrier?: string | null
          created_at?: string
          estimated_delivery?: string | null
          id?: string
          notes?: string | null
          order_id?: string
          status?: string
          timeline?: Json
          tracking_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      feature_flags: {
        Row: {
          category: string
          description: string
          is_configured: boolean
          is_enabled: boolean
          is_public: boolean
          key: string
          missing_dependency: string | null
          name: string
          updated_at: string
          updated_by: string | null
          updated_by_email: string | null
        }
        Insert: {
          category: string
          description: string
          is_configured?: boolean
          is_enabled?: boolean
          is_public?: boolean
          key: string
          missing_dependency?: string | null
          name: string
          updated_at?: string
          updated_by?: string | null
          updated_by_email?: string | null
        }
        Update: {
          category?: string
          description?: string
          is_configured?: boolean
          is_enabled?: boolean
          is_public?: boolean
          key?: string
          missing_dependency?: string | null
          name?: string
          updated_at?: string
          updated_by?: string | null
          updated_by_email?: string | null
        }
        Relationships: []
      }
      faqs: {
        Row: {
          answer: string
          category: string | null
          created_at: string
          id: string
          is_active: boolean | null
          question: string
          sort_order: number | null
        }
        Insert: {
          answer: string
          category?: string | null
          created_at?: string
          id?: string
          is_active?: boolean | null
          question: string
          sort_order?: number | null
        }
        Update: {
          answer?: string
          category?: string | null
          created_at?: string
          id?: string
          is_active?: boolean | null
          question?: string
          sort_order?: number | null
        }
        Relationships: []
      }
      health_concerns: {
        Row: {
          created_at: string
          description: string | null
          icon: string | null
          id: string
          name: string
          slug: string
          sort_order: number | null
        }
        Insert: {
          created_at?: string
          description?: string | null
          icon?: string | null
          id?: string
          name: string
          slug: string
          sort_order?: number | null
        }
        Update: {
          created_at?: string
          description?: string | null
          icon?: string | null
          id?: string
          name?: string
          slug?: string
          sort_order?: number | null
        }
        Relationships: []
      }
      loyalty_balances: {
        Row: {
          lifetime_points: number
          total_points: number | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          lifetime_points?: number
          total_points?: number | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          lifetime_points?: number
          total_points?: number | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      loyalty_points: {
        Row: {
          created_at: string | null
          description: string | null
          id: string
          order_id: string | null
          points: number
          type: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          id?: string
          order_id?: string | null
          points?: number
          type?: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          description?: string | null
          id?: string
          order_id?: string | null
          points?: number
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "loyalty_points_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          id: string
          is_read: boolean
          link: string | null
          message: string | null
          metadata: Json | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_read?: boolean
          link?: string | null
          message?: string | null
          metadata?: Json | null
          title: string
          type?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_read?: boolean
          link?: string | null
          message?: string | null
          metadata?: Json | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      order_items: {
        Row: {
          created_at: string
          id: string
          order_id: string
          price: number
          product_id: string | null
          product_image: string | null
          product_name: string
          quantity: number
        }
        Insert: {
          created_at?: string
          id?: string
          order_id: string
          price: number
          product_id?: string | null
          product_image?: string | null
          product_name: string
          quantity: number
        }
        Update: {
          created_at?: string
          id?: string
          order_id?: string
          price?: number
          product_id?: string | null
          product_image?: string | null
          product_name?: string
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          address_snapshot: Json | null
          coupon_code: string | null
          coupon_discount: number
          coupon_id: string | null
          created_at: string
          discount: number | null
          id: string
          loyalty_discount: number
          loyalty_points_redeemed: number
          manual_serviceability_review: boolean
          shipping: number | null
          status: string
          stock_deducted: boolean
          stripe_session_id: string | null
          subtotal: number
          total: number
          updated_at: string
          user_id: string | null
        }
        Insert: {
          address_snapshot?: Json | null
          coupon_code?: string | null
          coupon_discount?: number
          coupon_id?: string | null
          created_at?: string
          discount?: number | null
          id?: string
          loyalty_discount?: number
          loyalty_points_redeemed?: number
          manual_serviceability_review?: boolean
          shipping?: number | null
          status?: string
          stock_deducted?: boolean
          stripe_session_id?: string | null
          subtotal: number
          total: number
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          address_snapshot?: Json | null
          coupon_code?: string | null
          coupon_discount?: number
          coupon_id?: string | null
          created_at?: string
          discount?: number | null
          id?: string
          loyalty_discount?: number
          loyalty_points_redeemed?: number
          manual_serviceability_review?: boolean
          shipping?: number | null
          status?: string
          stock_deducted?: boolean
          stripe_session_id?: string | null
          subtotal?: number
          total?: number
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      product_bundles: {
        Row: {
          bundle_price: number
          created_at: string | null
          description: string | null
          height_cm: number
          id: string
          image_url: string | null
          is_active: boolean | null
          is_value_pack: boolean
          length_cm: number
          name: string
          original_total: number
          short_summary: string | null
          slug: string
          updated_at: string | null
          weight_grams: number
          width_cm: number
        }
        Insert: {
          bundle_price?: number
          created_at?: string | null
          description?: string | null
          height_cm?: number
          id?: string
          image_url?: string | null
          is_active?: boolean | null
          is_value_pack?: boolean
          length_cm?: number
          name: string
          original_total?: number
          short_summary?: string | null
          slug: string
          updated_at?: string | null
          weight_grams?: number
          width_cm?: number
        }
        Update: {
          bundle_price?: number
          created_at?: string | null
          description?: string | null
          height_cm?: number
          id?: string
          image_url?: string | null
          is_active?: boolean | null
          is_value_pack?: boolean
          length_cm?: number
          name?: string
          original_total?: number
          short_summary?: string | null
          slug?: string
          updated_at?: string | null
          weight_grams?: number
          width_cm?: number
        }
        Relationships: []
      }
      product_health_concerns: {
        Row: {
          concern_id: string
          product_id: string
        }
        Insert: {
          concern_id: string
          product_id: string
        }
        Update: {
          concern_id?: string
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_health_concerns_concern_id_fkey"
            columns: ["concern_id"]
            isOneToOne: false
            referencedRelation: "health_concerns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_health_concerns_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          badge: string | null
          benefits: string | null
          category_id: string | null
          created_at: string
          description: string | null
          gallery_urls: string[] | null
          height_cm: number
          how_to_use: string | null
          id: string
          image_url: string | null
          ingredients: string | null
          is_active: boolean | null
          is_featured: boolean | null
          length_cm: number
          name: string
          original_price: number | null
          price: number
          rating: number | null
          review_count: number | null
          short_description: string | null
          slug: string
          stock_quantity: number | null
          updated_at: string
          weight_grams: number
          width_cm: number
        }
        Insert: {
          badge?: string | null
          benefits?: string | null
          category_id?: string | null
          created_at?: string
          description?: string | null
          gallery_urls?: string[] | null
          height_cm?: number
          how_to_use?: string | null
          id?: string
          image_url?: string | null
          ingredients?: string | null
          is_active?: boolean | null
          is_featured?: boolean | null
          length_cm?: number
          name: string
          original_price?: number | null
          price: number
          rating?: number | null
          review_count?: number | null
          short_description?: string | null
          slug: string
          stock_quantity?: number | null
          updated_at?: string
          weight_grams?: number
          width_cm?: number
        }
        Update: {
          badge?: string | null
          benefits?: string | null
          category_id?: string | null
          created_at?: string
          description?: string | null
          gallery_urls?: string[] | null
          height_cm?: number
          how_to_use?: string | null
          id?: string
          image_url?: string | null
          ingredients?: string | null
          is_active?: boolean | null
          is_featured?: boolean | null
          length_cm?: number
          name?: string
          original_price?: number | null
          price?: number
          rating?: number | null
          review_count?: number | null
          short_description?: string | null
          slug?: string
          stock_quantity?: number | null
          updated_at?: string
          weight_grams?: number
          width_cm?: number
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          full_name: string | null
          id: string
          phone: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          id?: string
          phone?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          id?: string
          phone?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      referral_codes: {
        Row: {
          code: string
          created_at: string | null
          user_id: string
        }
        Insert: {
          code: string
          created_at?: string | null
          user_id: string
        }
        Update: {
          code?: string
          created_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      referrals: {
        Row: {
          created_at: string | null
          id: string
          qualifying_order_id: string | null
          referral_code: string
          referred_email: string
          referred_user_id: string | null
          referrer_id: string
          reward_coupon_code: string | null
          reward_coupon_id: string | null
          reward_error: string | null
          reward_given: boolean | null
          reward_type: string
          status: string | null
        }
        Insert: {
          created_at?: string | null
          id?: string
          qualifying_order_id?: string | null
          referral_code: string
          referred_email: string
          referred_user_id?: string | null
          referrer_id: string
          reward_coupon_code?: string | null
          reward_coupon_id?: string | null
          reward_error?: string | null
          reward_given?: boolean | null
          reward_type?: string
          status?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          qualifying_order_id?: string | null
          referral_code?: string
          referred_email?: string
          referred_user_id?: string | null
          referrer_id?: string
          reward_coupon_code?: string | null
          reward_coupon_id?: string | null
          reward_error?: string | null
          reward_given?: boolean | null
          reward_type?: string
          status?: string | null
        }
        Relationships: []
      }
      reviews: {
        Row: {
          content: string | null
          created_at: string
          id: string
          is_approved: boolean | null
          product_id: string
          rating: number
          title: string | null
          user_id: string
        }
        Insert: {
          content?: string | null
          created_at?: string
          id?: string
          is_approved?: boolean | null
          product_id: string
          rating: number
          title?: string | null
          user_id: string
        }
        Update: {
          content?: string | null
          created_at?: string
          id?: string
          is_approved?: boolean | null
          product_id?: string
          rating?: number
          title?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reviews_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      serviceable_pincodes: {
        Row: {
          city: string | null
          cod_available: boolean | null
          created_at: string
          estimated_days: number | null
          id: string
          pincode: string
          state: string | null
        }
        Insert: {
          city?: string | null
          cod_available?: boolean | null
          created_at?: string
          estimated_days?: number | null
          id?: string
          pincode: string
          state?: string | null
        }
        Update: {
          city?: string | null
          cod_available?: boolean | null
          created_at?: string
          estimated_days?: number | null
          id?: string
          pincode?: string
          state?: string | null
        }
        Relationships: []
      }
      site_settings: {
        Row: {
          id: string
          key: string
          updated_at: string
          value: string | null
        }
        Insert: {
          id?: string
          key: string
          updated_at?: string
          value?: string | null
        }
        Update: {
          id?: string
          key?: string
          updated_at?: string
          value?: string | null
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          cadence_days: number
          created_at: string
          discount_pct: number
          id: string
          last_charge_at: string | null
          next_charge_at: string
          product_id: string
          quantity: number
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          cadence_days: number
          created_at?: string
          discount_pct?: number
          id?: string
          last_charge_at?: string | null
          next_charge_at?: string
          product_id: string
          quantity?: number
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          cadence_days?: number
          created_at?: string
          discount_pct?: number
          id?: string
          last_charge_at?: string | null
          next_charge_at?: string
          product_id?: string
          quantity?: number
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      stock_movements: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          new_quantity: number
          notes: string | null
          previous_quantity: number
          product_id: string
          quantity_delta: number
          reason: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          new_quantity: number
          notes?: string | null
          previous_quantity: number
          product_id: string
          quantity_delta: number
          reason: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          new_quantity?: number
          notes?: string | null
          previous_quantity?: number
          product_id?: string
          quantity_delta?: number
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      testimonials: {
        Row: {
          city: string | null
          created_at: string
          id: string
          is_active: boolean | null
          name: string
          photo_url: string | null
          product: string | null
          quote: string
          rating: number | null
          sort_order: number | null
        }
        Insert: {
          city?: string | null
          created_at?: string
          id?: string
          is_active?: boolean | null
          name: string
          photo_url?: string | null
          product?: string | null
          quote: string
          rating?: number | null
          sort_order?: number | null
        }
        Update: {
          city?: string | null
          created_at?: string
          id?: string
          is_active?: boolean | null
          name?: string
          photo_url?: string | null
          product?: string | null
          quote?: string
          rating?: number | null
          sort_order?: number | null
        }
        Relationships: []
      }
      user_activity: {
        Row: {
          activity_type: string
          created_at: string
          id: string
          metadata: Json | null
          product_id: string | null
          session_id: string | null
          user_id: string | null
        }
        Insert: {
          activity_type: string
          created_at?: string
          id?: string
          metadata?: Json | null
          product_id?: string | null
          session_id?: string | null
          user_id?: string | null
        }
        Update: {
          activity_type?: string
          created_at?: string
          id?: string
          metadata?: Json | null
          product_id?: string | null
          session_id?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          is_master: boolean
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          id?: string
          is_master?: boolean
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          is_master?: boolean
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      wishlist_items: {
        Row: {
          created_at: string
          id: string
          product_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          product_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          product_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wishlist_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      customer_support_profiles: {
        Row: {
          created_at: string
          full_name: string | null
          phone: string | null
          user_id: string
        }
        Relationships: []
      }
      storefront_active_coupons: {
        Row: {
          applicable_ids: string[] | null
          applicable_to: string | null
          code: string
          discount_type: string
          discount_value: number
          display_from: string | null
          display_message: string | null
          display_title: string | null
          display_to: string | null
          id: string
          max_discount: number | null
          min_order_value: number | null
          valid_from: string | null
          valid_to: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      get_storefront_promotions: {
        Args: {
          p_category_id?: string | null
          p_product_id?: string | null
        }
        Returns: {
          applicable_ids: string[] | null
          applicable_to: string | null
          code: string
          discount_type: string
          discount_value: number
          display_from: string | null
          display_message: string | null
          display_title: string | null
          display_to: string | null
          id: string
          max_discount: number | null
          min_order_value: number | null
          valid_from: string | null
          valid_to: string | null
        }[]
      }
      validate_coupon: {
        Args: {
          p_cart_items?: Json
          p_code: string
          p_subtotal: number
          p_user_id?: string | null
        }
        Returns: Json
      }
      record_coupon_redemption: {
        Args: {
          p_coupon_id: string
          p_order_id?: string | null
        }
        Returns: boolean
      }
      admin_adjust_loyalty: {
        Args: { p_points: number; p_reason: string; p_user_id: string }
        Returns: undefined
      }
      create_referral: { Args: { p_email: string }; Returns: string }
      get_frequently_bought_together: {
        Args: { p_limit?: number; p_product_id: string }
        Returns: {
          badge: string | null
          benefits: string | null
          category_id: string | null
          created_at: string
          description: string | null
          gallery_urls: string[] | null
          height_cm: number
          how_to_use: string | null
          id: string
          image_url: string | null
          ingredients: string | null
          is_active: boolean | null
          is_featured: boolean | null
          length_cm: number
          name: string
          original_price: number | null
          price: number
          rating: number | null
          review_count: number | null
          short_description: string | null
          slug: string
          stock_quantity: number | null
          updated_at: string
          weight_grams: number
          width_cm: number
        }[]
        SetofOptions: {
          from: "*"
          to: "products"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_recommended_products: {
        Args: { p_limit?: number; p_user_id: string }
        Returns: {
          badge: string | null
          benefits: string | null
          category_id: string | null
          created_at: string
          description: string | null
          gallery_urls: string[] | null
          height_cm: number
          how_to_use: string | null
          id: string
          image_url: string | null
          ingredients: string | null
          is_active: boolean | null
          is_featured: boolean | null
          length_cm: number
          name: string
          original_price: number | null
          price: number
          rating: number | null
          review_count: number | null
          short_description: string | null
          slug: string
          stock_quantity: number | null
          updated_at: string
          weight_grams: number
          width_cm: number
        }[]
        SetofOptions: {
          from: "*"
          to: "products"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_trending_products: {
        Args: { p_limit?: number }
        Returns: {
          badge: string | null
          benefits: string | null
          category_id: string | null
          created_at: string
          description: string | null
          gallery_urls: string[] | null
          height_cm: number
          how_to_use: string | null
          id: string
          image_url: string | null
          ingredients: string | null
          is_active: boolean | null
          is_featured: boolean | null
          length_cm: number
          name: string
          original_price: number | null
          price: number
          rating: number | null
          review_count: number | null
          short_description: string | null
          slug: string
          stock_quantity: number | null
          updated_at: string
          weight_grams: number
          width_cm: number
        }[]
        SetofOptions: {
          from: "*"
          to: "products"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_user_tier: {
        Args: { p_user_id: string }
        Returns: {
          lifetime: number
          multiplier: number
          tier: string
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      redeem_loyalty_points: {
        Args: { p_order_id: string; p_points: number }
        Returns: Json
      }
      adjust_product_stock: {
        Args: {
          p_new_quantity: number
          p_notes?: string | null
          p_product_id: string
          p_reason: string
        }
        Returns: Json
      }
      remove_user_role: {
        Args: {
          p_role: string
          p_user_id: string
        }
        Returns: Json
      }
      update_feature_flag: {
        Args: {
          p_enabled: boolean
          p_key: string
        }
        Returns: Json
      }
      get_customer_support_profiles: {
        Args: Record<PropertyKey, never>
        Returns: {
          created_at: string
          full_name: string | null
          phone: string | null
          user_id: string
        }[]
      }
    }
    Enums: {
      app_role:
        | "admin"
        | "editor"
        | "moderator"
        | "user"
        | "content_manager"
        | "inventory_manager"
        | "customer_support"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: [
        "admin",
        "editor",
        "moderator",
        "user",
        "content_manager",
        "inventory_manager",
        "customer_support",
      ],
    },
  },
} as const
